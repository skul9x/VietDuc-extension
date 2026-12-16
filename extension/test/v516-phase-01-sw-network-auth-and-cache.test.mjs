import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_LEVEL2_PERMISSION_ID,
  COVER_SHEET_REPORT_ID,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  LOGIN_SIGN_PERMISSION_ID,
  MUC_A_FORM_CODE,
  MUC_A_REPORT_ID,
  MUC_B_FORM_CODE,
  MUC_B_REPORT_ID,
  PREOP_STAGES,
  REFERRAL_SIGN_PERMISSION_ID,
  STORAGE_KEYS,
  TREATMENT_SHEET_FORM_CODE,
  TREATMENT_SHEET_REPORT_ID,
} from "../src/shared/constants.js";
import { buildPreopSessionKey } from "../src/shared/preop-domain.js";
import { fetchWithTwoTierCache } from "../src/background/session-catalog-cache.js";
import {
  clearBearerToken,
  fetchLatestSurgery,
  fetchStaffDirectory,
  getBearerTokenStorageKey,
  getStaffCatalogStorageKey,
  readBearerToken,
} from "../src/background/his-api-service.js";
import {
  assignCoverSheetSigner,
  fetchPhieuInWithMucBFallback,
  requestHisApi,
} from "../src/background/cover-sheet-service.js";
import { autoFillAndSignMucA } from "../src/background/muc-a-service.js";
import {
  getReferralStatus,
  signDirectorTwoForms,
  signDischargeFourForms,
  signReferralFourForms,
} from "../src/background/referral-service.js";
import {
  getConsultationContext,
  getP205L2QueueState,
  signConsultationExtract,
} from "../src/background/consultation-service.js";
import {
  createNewTreatmentSheet,
  loadPatientClinicalContext,
  resolvePatientDiagnosisWithLazyFallback,
  runPreopCareLevel2,
  runPreopCement,
  runPreopMeal,
  runPreopMedicine,
  signTreatmentSheetP088,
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

function createJsonResponse(body, status = 200) {
  const textBody = body == null ? "" : typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return textBody;
    },
    async json() {
      return textBody ? JSON.parse(textBody) : null;
    },
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createSpyStorage(initial = {}, { supportsGetKeys = true } = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, structuredClone(v)]));
  const stats = {
    getCalls: [],
    setCalls: [],
    removeCalls: [],
    getKeysCalls: 0,
    getNullCalls: 0,
  };

  const storage = {
    _map: map,
    _stats: stats,
    async get(keys) {
      stats.getCalls.push(structuredClone(keys));
      if (keys == null) {
        stats.getNullCalls += 1;
        return Object.fromEntries([...map.entries()].map(([k, v]) => [k, structuredClone(v)]));
      }
      const keyList = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
      const out = {};
      for (const k of keyList) {
        if (map.has(k)) {
          out[k] = structuredClone(map.get(k));
        } else if (keys && typeof keys === "object" && !Array.isArray(keys) && k in keys) {
          out[k] = structuredClone(keys[k]);
        }
      }
      return out;
    },
    async set(items) {
      stats.setCalls.push(Object.keys(items ?? {}));
      for (const [k, v] of Object.entries(items ?? {})) {
        map.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      stats.removeCalls.push(list);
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

function createBarrier(expectedTags, onAllArrived) {
  const arrived = new Set();
  const deferreds = new Map();
  let released = false;

  return {
    arrived,
    waitFor(tag, value) {
      arrived.add(tag);
      let d = deferreds.get(tag);
      if (!d) {
        d = createDeferred();
        deferreds.set(tag, { d, value });
      }
      if (!released && expectedTags.every((t) => arrived.has(t))) {
        released = true;
        onAllArrived?.();
        queueMicrotask(() => {
          for (const entry of deferreds.values()) {
            entry.d.resolve(entry.value);
          }
        });
      }
      return d.promise;
    },
  };
}

const DEFAULT_SETTINGS = {
  templateCase: "lung",
  dischargeMode: "ra_vien",
  departmentHeadCode: "VD01207",
  hospitalDirectorCode: "VD01207",
  consultationChairCode: "VD01207",
  consultationSecretaryCode: "",
};

const KCV_CATALOG = [
  { id: 1207, ma: "VD01207", ten: "Vũ Văn Cường", taiKhoan: "VD01207" },
];
const LOGIN_CATALOG = [
  { id: 4586, ma: "BS_KIEM_THU", ten: "BS Kiem Thu", taiKhoan: "BS_KIEM_THU" },
];

describe("v5.16 Phase 01: SW Network, Auth & Cache Hardening", () => {
  describe("1. Parallel Read Waves & Strict Write Ordering (PERF-001)", () => {
    it("overlaps Step B (L2) preconditions concurrently in assignCoverSheetSigner while keeping writes sequential and 200-first for P478", async () => {
      const jwt = createFakeJwt();
      const storage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });

      const settingsDeferred = createDeferred();
      const settingsStorage = {
        async get() {
          barrier.waitFor("settings", { [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_SETTINGS });
          return settingsDeferred.promise;
        },
        async set() {},
      };

      const callLog = [];
      let barrierReleased = false;
      const barrier = createBarrier(["settings", "kcv2202", "l2Get"], () => {
        barrierReleased = true;
        settingsDeferred.resolve({ [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_SETTINGS });
      });

      let p478GetCount = 0;
      const fetchImpl = async (url, init = {}) => {
        const method = init.method || "GET";
        callLog.push(`${method} ${url}`);

        if (url.includes("/nb-dot-dieu-tri/phieu-in/594441")) {
          // Verify P478 assignCoverSheetSigner with includeMucB:false still queries 200 first.
          assert.match(url, /chiDinhTuLoaiDichVu=200/);
          return createJsonResponse({
            code: 0,
            data: [
              {
                maPhieu: COVER_SHEET_FORM_CODE,
                baoCaoId: COVER_SHEET_REPORT_ID,
                dsSoPhieu: [
                  {
                    maPhieu: COVER_SHEET_FORM_CODE,
                    baoCaoId: COVER_SHEET_REPORT_ID,
                    soCapKy: 2,
                    trangThai: 10,
                    lichSuKyId: 9001,
                    dsChuKy: [{ chuKySo: 1, nguoiKyId: 4586, trangThai: 10 }],
                  },
                ],
              },
            ],
          });
        }

        if (url.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
          return barrier.waitFor("kcv2202", createJsonResponse({ code: 0, data: KCV_CATALOG }));
        }

        if (url.includes("/nb-benh-an-to-bia/594441") && method === "GET") {
          p478GetCount += 1;
          if (p478GetCount === 1) {
            return barrier.waitFor(
              "l2Get",
              createJsonResponse({
                code: 0,
                data: {
                  id: 594441,
                  lichSuKy: {
                    id: 9001,
                    soCapKy: 2,
                    dsChuKy: [{ chuKySo: 1, nguoiKyId: 4586, trangThai: 10 }],
                  },
                },
              })
            );
          }
          return createJsonResponse({ code: 0, data: { id: 594441 } });
        }

        if (url.includes("/nb-benh-an-to-bia/594441") && method === "PUT") {
          assert.equal(barrierReleased, true, "PUT must run only after Step B preconditions finish");
          return createJsonResponse({ code: 0, data: { id: 594441 } });
        }

        if (url.includes("/nv-lich-su-ky/trinh-ky") && method === "POST") {
          assert.equal(barrierReleased, true, "trinh-ky must run only after PUT");
          return createJsonResponse("", 200);
        }

        throw new Error(`Unexpected fetch: ${method} ${url}`);
      };

      const res = await assignCoverSheetSigner("594441", {
        fetchImpl,
        storage,
        settingsStorage,
        includeMucB: false,
        timeoutMs: 1000,
        apiOrigin: HIS_API_ORIGIN,
        webOrigin: HIS_WEB_ORIGIN,
      });

      assert.equal(res.ok, true);
      assert.equal(barrierReleased, true);
      assert.equal(res.data.coverSheet.level2Performed, true);
      const putIdx = callLog.findIndex((entry) => entry.startsWith("PUT "));
      const postIdx = callLog.findIndex((entry) => entry.startsWith("POST "));
      assert.ok(putIdx > 0 && postIdx > putIdx, "L2 PUT must precede POST /trinh-ky");
    });

    it("enforces deterministic auth error precedence in Step B (401 on L2 GET wins over non-auth catalog error)", async () => {
      const jwt = createFakeJwt();
      const storage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });

      const fetchImpl = async (url) => {
        if (url.includes("/nb-dot-dieu-tri/phieu-in/")) {
          return createJsonResponse({
            code: 0,
            data: [
              {
                maPhieu: COVER_SHEET_FORM_CODE,
                baoCaoId: COVER_SHEET_REPORT_ID,
                dsSoPhieu: [
                  {
                    maPhieu: COVER_SHEET_FORM_CODE,
                    baoCaoId: COVER_SHEET_REPORT_ID,
                    soCapKy: 2,
                    trangThai: 10,
                    lichSuKyId: 9001,
                    dsChuKy: [{ chuKySo: 1, nguoiKyId: 4586, trangThai: 10 }],
                  },
                ],
              },
            ],
          });
        }
        if (url.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
          return createJsonResponse({ code: 500, message: "Catalog error" }, 500);
        }
        if (url.includes("/nb-benh-an-to-bia/")) {
          return createJsonResponse({ message: "Unauthorized" }, 401);
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const res = await assignCoverSheetSigner("594441", {
        fetchImpl,
        storage,
        settings: DEFAULT_SETTINGS,
        includeMucB: false,
      });

      assert.equal(res.ok, false);
      assert.equal(res.code, "UNAUTHORIZED");
      assert.equal(storage._map.has(getBearerTokenStorageKey(HIS_API_ORIGIN)), false);
    });

    it("skips GET /noi-tru in 4-form signing, overlaps settings + context, and retains GET /noi-tru in getReferralStatus", async () => {
      const jwt = createFakeJwt();
      const storage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
        [`${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}::${LOGIN_SIGN_PERMISSION_ID}`]: {
          data: LOGIN_CATALOG,
          expiresAt: Date.now() + 60_000,
        },
      });

      const settingsDeferred = createDeferred();
      const settingsStorage = {
        async get() {
          barrier.waitFor("settings", null);
          return settingsDeferred.promise;
        },
      };

      let barrierReleased = false;
      const barrier = createBarrier(["settings", "chuyenVien", "phieuIn"], () => {
        barrierReleased = true;
        settingsDeferred.resolve({ [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_SETTINGS });
      });

      let noiTruCalls = 0;
      const writeOrder = [];
      let postSign = false;

      const fetchImpl = async (url, init = {}) => {
        const method = init.method || "GET";
        if (url.includes("/nb-dot-dieu-tri/noi-tru/")) {
          noiTruCalls += 1;
          return createJsonResponse({ code: 0, data: { diaChi: "123 Tràng Thi" } });
        }
        if (url.includes("/nb-chuyen-vien?")) {
          return barrier.waitFor(
            "chuyenVien",
            createJsonResponse({
              code: 0,
              data: [{ id: 88, soPhieu: "CV01", vienChuyenDen: { ten: "BV X" } }],
            })
          );
        }
        if (url.includes("/nb-dot-dieu-tri/phieu-in/587722")) {
          if (!postSign) {
            return barrier.waitFor(
              "phieuIn",
              createJsonResponse({
                code: 0,
                data: [
                  {
                    maPhieu: "P036",
                    baoCaoId: 128,
                    dsSoPhieu: [{ maPhieu: "P036", baoCaoId: 128, trangThai: 0, dsChuKy: [] }],
                  },
                  {
                    maPhieu: "P054",
                    baoCaoId: 7,
                    dsSoPhieu: [
                      {
                        maPhieu: "P054",
                        baoCaoId: 7,
                        trangThai: 10,
                        lichSuKyId: 501,
                        dsChuKy: [{ chuKySo: 1, nguoiKyId: 1207 }],
                      },
                    ],
                  },
                ],
              })
            );
          }
          return createJsonResponse({
            code: 0,
            data: [
              {
                maPhieu: "P036",
                baoCaoId: 128,
                dsSoPhieu: [
                  {
                    maPhieu: "P036",
                    baoCaoId: 128,
                    trangThai: 10,
                    lichSuKyId: 502,
                    dsChuKy: [{ chuKySo: 1, nguoiKyId: 4586 }],
                  },
                ],
              },
              {
                maPhieu: "P054",
                baoCaoId: 7,
                dsSoPhieu: [
                  {
                    maPhieu: "P054",
                    baoCaoId: 7,
                    trangThai: 10,
                    lichSuKyId: 501,
                    dsChuKy: [{ chuKySo: 1, nguoiKyId: 1207 }],
                  },
                ],
              },
            ],
          });
        }
        if (url.includes("/nb-dot-dieu-tri/phieu-ra-vien/587722")) {
          assert.equal(barrierReleased, true);
          writeOrder.push("render_P036");
          return createJsonResponse({ code: 0, data: { id: 7701 } });
        }
        if (url.includes("/nv-lich-su-ky/trinh-ky") && method === "POST") {
          assert.equal(barrierReleased, true);
          writeOrder.push("trinh_ky_P036");
          postSign = true;
          return createJsonResponse("", 200);
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`);
      };

      const signRes = await signReferralFourForms("587722", {}, { fetchImpl, storage, settingsStorage });
      assert.equal(signRes.ok, true);
      assert.equal(barrierReleased, true);
      assert.equal(noiTruCalls, 0, "signReferralFourForms must skip GET /noi-tru");
      assert.equal(signRes.data.patientAddress, null);
      assert.deepEqual(writeOrder, ["render_P036", "trinh_ky_P036"]);

      // Also verify signDischargeFourForms skips GET /noi-tru
      const signDisRes = await signDischargeFourForms(
        "587722",
        {},
        {
          fetchImpl: async (url) => {
            if (url.includes("/noi-tru/")) {
              noiTruCalls += 1;
            }
            if (url.includes("/phieu-in/")) {
              return createJsonResponse({ code: 0, data: [] });
            }
            throw new Error(`Unexpected URL: ${url}`);
          },
          storage,
          settingsStorage,
        }
      );
      assert.equal(signDisRes.ok, true);
      assert.equal(noiTruCalls, 0, "signDischargeFourForms must skip GET /noi-tru");

      // Confirm getReferralStatus still fetches GET /noi-tru
      const statusRes = await getReferralStatus("587722", {
        fetchImpl: async (url) => {
          if (url.includes("/noi-tru/")) {
            noiTruCalls += 1;
            return createJsonResponse({ code: 0, data: { diaChi: "123 Tràng Thi" } });
          }
          if (url.includes("/nb-chuyen-vien?")) {
            return createJsonResponse({ code: 0, data: [] });
          }
          if (url.includes("/phieu-in/")) {
            return createJsonResponse({ code: 0, data: [] });
          }
          throw new Error(`Unexpected URL: ${url}`);
        },
        storage,
      });
      assert.equal(statusRes.ok, true);
      assert.equal(noiTruCalls, 1);
      assert.equal(statusRes.data.patientAddress, "123 Tràng Thi");
    });

    it("overlaps settings + KCV 2202 + phieu-in concurrently in signDirectorTwoForms before sequential trinh-ky writes", async () => {
      const jwt = createFakeJwt();
      const storage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });

      const settingsDeferred = createDeferred();
      const settingsStorage = {
        async get() {
          barrier.waitFor("settings", null);
          return settingsDeferred.promise;
        },
      };

      let barrierReleased = false;
      const barrier = createBarrier(["settings", "kcv2202", "phieuIn"], () => {
        barrierReleased = true;
        settingsDeferred.resolve({ [STORAGE_KEYS.DISCHARGE_SETTINGS]: DEFAULT_SETTINGS });
      });

      const postBodies = [];
      let signedOnce = false;
      const fetchImpl = async (url, init = {}) => {
        const method = init.method || "GET";
        if (url.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
          return barrier.waitFor("kcv2202", createJsonResponse({ code: 0, data: KCV_CATALOG }));
        }
        if (url.includes("/nb-dot-dieu-tri/phieu-in/594441")) {
          if (!signedOnce) {
            return barrier.waitFor(
              "phieuIn",
              createJsonResponse({
                code: 0,
                data: [
                  {
                    maPhieu: "P036",
                    baoCaoId: 128,
                    dsSoPhieu: [
                      {
                        maPhieu: "P036",
                        baoCaoId: 128,
                        soCapKy: 2,
                        lichSuKyId: 3001,
                        trangThai: 50,
                        dsChuKy: [{ chuKySo: 1, lichSuKyId: 3001, trangThai: 50, fileSauKy: "ok.pdf" }],
                      },
                    ],
                  },
                ],
              })
            );
          }
          return createJsonResponse({
            code: 0,
            data: [
              {
                maPhieu: "P036",
                baoCaoId: 128,
                dsSoPhieu: [
                  {
                    maPhieu: "P036",
                    baoCaoId: 128,
                    soCapKy: 2,
                    lichSuKyId: 3001,
                    trangThai: 50,
                    dsChuKy: [
                      { chuKySo: 1, lichSuKyId: 3001, trangThai: 50, fileSauKy: "ok.pdf" },
                      { chuKySo: 2, lichSuKyId: 3001, nguoiKyId: 1207, trangThai: 10 },
                    ],
                  },
                ],
              },
            ],
          });
        }
        if (url.includes("/nv-lich-su-ky/trinh-ky") && method === "POST") {
          assert.equal(barrierReleased, true);
          signedOnce = true;
          postBodies.push(JSON.parse(init.body));
          return createJsonResponse("", 200);
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`);
      };

      const res = await signDirectorTwoForms("594441", {}, { fetchImpl, storage, settingsStorage });
      assert.equal(res.ok, true);
      assert.equal(barrierReleased, true);
      assert.equal(postBodies.length, 1);
      assert.equal(postBodies[0].nguoiKyId, 1207);
    });

    it("overlaps fetchStaffDirectory with noiTruRes (and dotDieuTriRes for clinic_consultation) when consultationSecretaryCode is empty", async () => {
      const jwt = createFakeJwt();
      const storage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });

      let inpatientReleased = false;
      const inpatientBarrier = createBarrier(["noiTru", "staff"], () => {
        inpatientReleased = true;
      });

      const inpatientRes = await getConsultationContext(
        { nbDotDieuTriId: "587722", settings: { ...DEFAULT_SETTINGS, consultationSecretaryCode: "" } },
        {
          storage,
          fetchImpl: async (url) => {
            if (url.includes("/nb-dot-dieu-tri/noi-tru/587722")) {
              return inpatientBarrier.waitFor(
                "noiTru",
                createJsonResponse({
                  code: 0,
                  data: {
                    gioiTinh: 1,
                    ngaySinh: "1985-05-10",
                    tenKhoaNb: "Khoa Phẫu thuật Cột sống",
                    khoaNbVietTat: "PTCS",
                  },
                })
              );
            }
            if (url.includes("/dm-nhan-vien/tong-hop")) {
              return inpatientBarrier.waitFor(
                "staff",
                createJsonResponse({
                  code: 0,
                  data: [{ id: 4586, ma: "BS_KIEM_THU", ten: "BS Kiem Thu" }],
                })
              );
            }
            throw new Error(`Unexpected URL: ${url}`);
          },
        }
      );

      assert.equal(inpatientRes.ok, true);
      assert.equal(inpatientReleased, true);

      // Clinic consultation overlap test (with fresh storage so Tier-1/Tier-2 staff cache is cold)
      const clinicStorage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });
      let clinicReleased = false;
      const clinicBarrier = createBarrier(["dotDieuTri", "staff"], () => {
        clinicReleased = true;
      });

      const clinicRes = await getConsultationContext(
        {
          nbDotDieuTriId: "609248",
          routeType: "clinic_consultation",
          settings: { ...DEFAULT_SETTINGS, consultationSecretaryCode: "" },
        },
        {
          storage: clinicStorage,
          fetchImpl: async (url) => {
            if (url.includes("/nb-dot-dieu-tri/609248")) {
              return clinicBarrier.waitFor(
                "dotDieuTri",
                createJsonResponse({
                  code: 0,
                  data: { gioiTinh: 2, ngaySinh: "1990-01-02" },
                })
              );
            }
            if (url.includes("/dm-nhan-vien/tong-hop")) {
              return clinicBarrier.waitFor(
                "staff",
                createJsonResponse({
                  code: 0,
                  data: [{ id: 4586, ma: "BS_KIEM_THU", ten: "BS Kiem Thu" }],
                })
              );
            }
            throw new Error(`Unexpected URL: ${url}`);
          },
        }
      );

      assert.equal(clinicRes.ok, true);
      assert.equal(clinicReleased, true);
    });

    it("overlaps ton-tai-to-dieu-tri in Wave 2 of loadPatientClinicalContext / runPreopCareLevel2 while keeping direct createNewTreatmentSheet standalone check (D1)", async () => {
      const jwt = createFakeJwt();
      const storage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });

      let wave2Released = false;
      const wave2Barrier = createBarrier(["tongHop", "tonTai"], () => {
        wave2Released = true;
      });
      const callOrder = [];

      const careRes = await runPreopCareLevel2(
        { nbDotDieuTriId: "597314", templateCase: "lung" },
        {
          storage,
          nowDate: new Date(2026, 11, 16, 8, 30, 0),
          fetchImpl: async (url, init = {}) => {
            const method = init.method || "GET";
            callOrder.push(`${method} ${url}`);
            if (url.includes("/nb-dot-dieu-tri/597314")) {
              return createJsonResponse({ code: 0, data: { id: 597314, khoaId: 180 } });
            }
            if (url.includes("/nb-dot-dieu-tri/noi-tru/597314")) {
              return createJsonResponse({
                code: 0,
                data: {
                  khoaNbId: 180,
                  dsCdChinh: [{ id: 10, ma: "M51.1", ten: "Thoát vị đĩa đệm" }],
                },
              });
            }
            if (url.includes("/nb-chi-so-song")) {
              return createJsonResponse({ code: 0, data: [] });
            }
            if (url.includes("/nb-to-dieu-tri/tong-hop")) {
              return wave2Barrier.waitFor("tongHop", createJsonResponse({ code: 0, data: [] }));
            }
            if (url.includes("/nb-to-dieu-tri/ton-tai-to-dieu-tri")) {
              return wave2Barrier.waitFor("tonTai", createJsonResponse({ code: 0, data: false }));
            }
            if (url.endsWith("/api/his/v1/nb-to-dieu-tri") && method === "POST") {
              assert.equal(wave2Released, true, "POST /nb-to-dieu-tri must wait for Wave 2");
              return createJsonResponse({ code: 0, data: { id: 778899 } });
            }
            throw new Error(`Unexpected fetch: ${method} ${url}`);
          },
        }
      );

      assert.equal(careRes.ok, true);
      assert.equal(wave2Released, true);
      assert.equal(careRes.data.toDieuTriId, 778899);

      // Direct createNewTreatmentSheet without preCheckedExistsRes must still issue ton-tai-to-dieu-tri
      let directExistsCalls = 0;
      const directCreateRes = await createNewTreatmentSheet({
        patientId: "597314",
        signerNhanVienId: 4586,
        thoiGianYLenh: "2026-12-16 08:30:00",
        dienBienBenh: "Test",
        clinicalContext: {
          khoaId: 180,
          noiTruDetail: {
            khoaNbId: 180,
            dsCdChinh: [{ id: 10, ma: "M51.1", ten: "Thoát vị đĩa đệm" }],
          },
        },
        apiOrigin: HIS_API_ORIGIN,
        webOrigin: HIS_WEB_ORIGIN,
        bearerToken: jwt,
        storage,
        fetchImpl: async (url, init = {}) => {
          if (url.includes("/nb-to-dieu-tri/ton-tai-to-dieu-tri")) {
            directExistsCalls += 1;
            return createJsonResponse({ code: 0, data: false });
          }
          if (url.endsWith("/api/his/v1/nb-to-dieu-tri") && init.method === "POST") {
            assert.equal(directExistsCalls, 1);
            return createJsonResponse({ code: 0, data: { id: 778900 } });
          }
          throw new Error(`Unexpected fetch: ${init.method} ${url}`);
        },
      });
      assert.equal(directCreateRes.ok, true);
      assert.equal(directExistsCalls, 1);
    });

    it("reuses single GET /noi-tru and overlaps drug/warehouse, meal/tech-service, and P088 phieu-in/editor reads in preop-service", async () => {
      const jwt = createFakeJwt();
      const nowDate = new Date(2026, 11, 16, 9, 0, 0);
      const nowMs = nowDate.getTime();
      const storage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });

      // Seed ENEMA_ORDERED state for Medicine test
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "597314",
          signerNhanVienId: 4586,
          nowMs,
          state: {
            stage: PREOP_STAGES.ENEMA_ORDERED,
            toDieuTriId: 9901,
            thoiGianYLenh: "2026-12-16 09:00:00",
          },
        },
        storage
      );

      let medNoiTruCount = 0;
      let medWaveReleased = false;
      const medWaveBarrier = createBarrier(["pharmacy", "existingDrugs"], () => {
        medWaveReleased = true;
      });
      const medSequence = [];

      const medRes = await runPreopMedicine(
        { nbDotDieuTriId: "597314" },
        {
          storage,
          nowDate,
          nowMs,
          fetchImpl: async (url, init = {}) => {
            const method = init.method || "GET";
            medSequence.push(`${method} ${url}`);
            if (url.includes("/nb-dot-dieu-tri/noi-tru/597314")) {
              medNoiTruCount += 1;
              return createJsonResponse({
                code: 0,
                data: {
                  khoaNbId: 180,
                  phongId: 22,
                  doiTuong: 2,
                  doiTuongKcb: 3,
                  dsCdChinh: [{ id: 10, ma: "M51.1", ten: "Thoát vị" }],
                },
              });
            }
            if (url.includes("/kho-thiet-lap-chon-kho/theo-tai-khoan")) {
              return medWaveBarrier.waitFor(
                "pharmacy",
                createJsonResponse({ code: 0, data: [{ id: 55, macDinh: true }] })
              );
            }
            if (url.includes("/nb-dv-thuoc/tong-hop")) {
              return medWaveBarrier.waitFor("existingDrugs", createJsonResponse({ code: 0, data: [] }));
            }
            if (url.includes("/kho-ton-kho/tong-hop") && method === "PUT") {
              assert.equal(medWaveReleased, true);
              return createJsonResponse({
                code: 0,
                data: [
                  { dichVuId: 46001, ma: "SED5", ten: "Seduxen 5mg", soLuongKhaDung: 10 },
                ],
              });
            }
            if (url.includes("/nb-dv-thuoc/tinh-tien") || url.includes("/nb-dv-thuoc/tuong-tac-thuoc")) {
              return createJsonResponse({ code: 0, data: [{}] });
            }
            if (url.endsWith("/api/his/v1/nb-dv-thuoc") && method === "POST") {
              return createJsonResponse({ code: 0, data: [{ id: 8801 }] });
            }
            if (url.includes("/nb-to-dieu-tri/tong-hop/9901")) {
              return createJsonResponse({
                code: 0,
                data: { id: 9901, yKienTruongKhoa: "Đồng ý", dsThuoc: [] },
              });
            }
            if (url.includes("/nb-dot-dieu-tri/phieu-in/597314")) {
              const signed = medSequence.some((item) => item.includes("/nv-lich-su-ky/trinh-ky"));
              return createJsonResponse({
                code: 0,
                data: [
                  {
                    maPhieu: TREATMENT_SHEET_FORM_CODE,
                    baoCaoId: TREATMENT_SHEET_REPORT_ID,
                    dsSoPhieu: [
                      {
                        maPhieu: TREATMENT_SHEET_FORM_CODE,
                        baoCaoId: TREATMENT_SHEET_REPORT_ID,
                        soPhieu: 9901,
                        chiDinhTuDichVuId: 9901,
                        trangThai: signed ? 10 : 0,
                        dsChuKy: signed ? [{ chuKySo: 1, nguoiKyId: 4586 }] : [],
                      },
                    ],
                  },
                ],
              });
            }
            if (url.includes("/nb-to-dieu-tri/to-dieu-tri/9901")) {
              return createJsonResponse({
                code: 0,
                data: {
                  dsToDieuTri: [
                    {
                      id: 9901,
                      nbDotDieuTriId: 597314,
                      dsCdChinhId: [10],
                      dsCdChinh: [{ id: 10, ma: "M51.1", ten: "Thoát vị" }],
                      cdChinh: "M51.1 - Thoát vị",
                      maCdChinh: "M51.1",
                      tenCdChinh: "Thoát vị",
                    },
                  ],
                },
              });
            }
            if (url.endsWith("/api/his/v1/nb-to-dieu-tri") && method === "PATCH") {
              return createJsonResponse({ code: 0, data: [{ id: 9901 }] });
            }
            if (url.includes("/nv-lich-su-ky/trinh-ky") && method === "POST") {
              return createJsonResponse("", 200);
            }
            throw new Error(`Unexpected med fetch: ${method} ${url}`);
          },
        }
      );

      assert.equal(medRes.ok, true);
      assert.equal(medWaveReleased, true);
      assert.equal(medNoiTruCount, 1, "runPreopMedicine must fetch /noi-tru only once");

      // Cement from IDLE: also 1 GET /noi-tru and overlapped pharmacy+existingDrugs
      const cementStorage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });
      let cementNoiTruCount = 0;
      const cementRes = await runPreopCement(
        { nbDotDieuTriId: "597314", templateCase: "lung" },
        {
          storage: cementStorage,
          nowDate,
          nowMs,
          fetchImpl: async (url, init = {}) => {
            const method = init.method || "GET";
            if (url.includes("/nb-dot-dieu-tri/597314")) {
              return createJsonResponse({ code: 0, data: { id: 597314, khoaId: 180 } });
            }
            if (url.includes("/nb-dot-dieu-tri/noi-tru/597314")) {
              cementNoiTruCount += 1;
              return createJsonResponse({
                code: 0,
                data: {
                  khoaNbId: 180,
                  phongId: 22,
                  dsCdChinh: [{ id: 10, ma: "M51.1", ten: "Thoát vị" }],
                },
              });
            }
            if (url.includes("/nb-chi-so-song")) {
              return createJsonResponse({ code: 0, data: [] });
            }
            if (url.includes("/nb-to-dieu-tri/tong-hop?nbDotDieuTriId")) {
              return createJsonResponse({ code: 0, data: [] });
            }
            if (url.includes("/nb-to-dieu-tri/ton-tai-to-dieu-tri")) {
              return createJsonResponse({ code: 0, data: false });
            }
            if (url.endsWith("/api/his/v1/nb-to-dieu-tri") && method === "POST") {
              return createJsonResponse({ code: 0, data: { id: 9902 } });
            }
            if (url.includes("/kho-thiet-lap-chon-kho/theo-tai-khoan")) {
              return createJsonResponse({ code: 0, data: [{ id: 55, macDinh: true }] });
            }
            if (url.includes("/nb-dv-thuoc/tong-hop")) {
              return createJsonResponse({ code: 0, data: [] });
            }
            if (url.includes("/kho-ton-kho/tong-hop")) {
              return createJsonResponse({
                code: 0,
                data: [{ dichVuId: 46001, ma: "SED5", ten: "Seduxen 5mg", soLuongKhaDung: 10 }],
              });
            }
            if (url.includes("/nb-dv-thuoc/tinh-tien") || url.includes("/nb-dv-thuoc/tuong-tac-thuoc")) {
              return createJsonResponse({ code: 0, data: [{}] });
            }
            if (url.endsWith("/api/his/v1/nb-dv-thuoc") && method === "POST") {
              return createJsonResponse({ code: 0, data: [{ id: 8802 }] });
            }
            if (url.includes("/nb-to-dieu-tri/tong-hop/9902")) {
              return createJsonResponse({
                code: 0,
                data: { id: 9902, yKienTruongKhoa: "Đồng ý", dsThuoc: [] },
              });
            }
            if (url.includes("/nb-dot-dieu-tri/phieu-in/597314")) {
              return createJsonResponse({
                code: 0,
                data: [
                  {
                    maPhieu: TREATMENT_SHEET_FORM_CODE,
                    baoCaoId: TREATMENT_SHEET_REPORT_ID,
                    dsSoPhieu: [
                      {
                        maPhieu: TREATMENT_SHEET_FORM_CODE,
                        baoCaoId: TREATMENT_SHEET_REPORT_ID,
                        soPhieu: 9902,
                        chiDinhTuDichVuId: 9902,
                        trangThai: 0,
                        dsChuKy: [],
                      },
                    ],
                  },
                ],
              });
            }
            if (url.includes("/nb-to-dieu-tri/to-dieu-tri/9902")) {
              return createJsonResponse({
                code: 0,
                data: {
                  dsToDieuTri: [
                    {
                      id: 9902,
                      dsCdChinhId: [10],
                      dsCdChinh: [{ id: 10, ma: "M51.1", ten: "Thoát vị" }],
                      cdChinh: "M51.1 - Thoát vị",
                      maCdChinh: "M51.1",
                      tenCdChinh: "Thoát vị",
                    },
                  ],
                },
              });
            }
            if (url.endsWith("/api/his/v1/nb-to-dieu-tri") && method === "PATCH") {
              return createJsonResponse({ code: 0, data: [{ id: 9902 }] });
            }
            if (url.includes("/nv-lich-su-ky/trinh-ky") && method === "POST") {
              return createJsonResponse("", 200);
            }
            throw new Error(`Unexpected cement fetch: ${method} ${url}`);
          },
        }
      );
      assert.equal(cementRes.ok, true);
      assert.equal(cementNoiTruCount, 1, "runPreopCement must fetch /noi-tru only once");

      // Meal fresh path: overlaps nb-dv-suat-an/tong-hop + dm-dv-ky-thuat/tong-hop and P088 phieu-in + editor
      const mealStorage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });
      let mealNoiTruCount = 0;
      let mealWaveReleased = false;
      const mealWaveBarrier = createBarrier(["existingMeal", "mealCatalog"], () => {
        mealWaveReleased = true;
      });
      let p088WaveReleased = false;
      const p088WaveBarrier = createBarrier(["p088PhieuIn", "p088Editor"], () => {
        p088WaveReleased = true;
      });
      let mealSigned = false;

      const mealRes = await runPreopMeal(
        { nbDotDieuTriId: "597314", dateOffset: 1 },
        {
          storage: mealStorage,
          nowDate,
          nowMs,
          fetchImpl: async (url, init = {}) => {
            const method = init.method || "GET";
            if (url.includes("/nb-dot-dieu-tri/597314")) {
              return createJsonResponse({ code: 0, data: { id: 597314, khoaId: 180 } });
            }
            if (url.includes("/nb-dot-dieu-tri/noi-tru/597314")) {
              mealNoiTruCount += 1;
              return createJsonResponse({
                code: 0,
                data: {
                  khoaNbId: 180,
                  doiTuong: 2,
                  doiTuongKcb: 3,
                  dsCdChinh: [{ id: 10, ma: "M51.1", ten: "Thoát vị" }],
                },
              });
            }
            if (url.includes("/nb-chi-so-song")) {
              return createJsonResponse({ code: 0, data: [] });
            }
            if (url.includes("/nb-to-dieu-tri/tong-hop")) {
              return createJsonResponse({ code: 0, data: [] });
            }
            if (url.includes("/nb-to-dieu-tri/ton-tai-to-dieu-tri")) {
              return createJsonResponse({ code: 0, data: false });
            }
            if (url.endsWith("/api/his/v1/nb-to-dieu-tri") && method === "POST") {
              return createJsonResponse({ code: 0, data: { id: 9903 } });
            }
            if (url.includes("/nb-dv-suat-an/tong-hop")) {
              return mealWaveBarrier.waitFor("existingMeal", createJsonResponse({ code: 0, data: [] }));
            }
            if (url.includes("/dm-dv-ky-thuat/tong-hop")) {
              return mealWaveBarrier.waitFor(
                "mealCatalog",
                createJsonResponse({
                  code: 0,
                  data: [{ dichVuId: 7001, ma: "PT00.Trưa", ten: "Suất ăn PT00.Trưa" }],
                })
              );
            }
            if (url.includes("/nb-dv-suat-an/tinh-tien")) {
              assert.equal(mealWaveReleased, true);
              return createJsonResponse({ code: 0, data: [{}] });
            }
            if (url.endsWith("/api/his/v1/nb-dv-suat-an") && method === "POST") {
              return createJsonResponse({ code: 0, data: [{ id: 5501 }] });
            }
            if (url.includes("/nb-dot-dieu-tri/phieu-in/597314")) {
              if (!mealSigned) {
                return p088WaveBarrier.waitFor(
                  "p088PhieuIn",
                  createJsonResponse({
                    code: 0,
                    data: [
                      {
                        maPhieu: TREATMENT_SHEET_FORM_CODE,
                        baoCaoId: TREATMENT_SHEET_REPORT_ID,
                        dsSoPhieu: [
                          {
                            maPhieu: TREATMENT_SHEET_FORM_CODE,
                            baoCaoId: TREATMENT_SHEET_REPORT_ID,
                            soPhieu: 9903,
                            chiDinhTuDichVuId: 9903,
                            trangThai: 0,
                            dsChuKy: [],
                          },
                        ],
                      },
                    ],
                  })
                );
              }
              return createJsonResponse({
                code: 0,
                data: [
                  {
                    maPhieu: TREATMENT_SHEET_FORM_CODE,
                    baoCaoId: TREATMENT_SHEET_REPORT_ID,
                    dsSoPhieu: [
                      {
                        maPhieu: TREATMENT_SHEET_FORM_CODE,
                        baoCaoId: TREATMENT_SHEET_REPORT_ID,
                        soPhieu: 9903,
                        chiDinhTuDichVuId: 9903,
                        trangThai: 10,
                        dsChuKy: [{ chuKySo: 1, nguoiKyId: 4586 }],
                      },
                    ],
                  },
                ],
              });
            }
            if (url.includes("/nb-to-dieu-tri/to-dieu-tri/9903")) {
              return p088WaveBarrier.waitFor(
                "p088Editor",
                createJsonResponse({
                  code: 0,
                  data: {
                    dsToDieuTri: [
                      {
                        id: 9903,
                        dsCdChinhId: [10],
                        dsCdChinh: [{ id: 10, ma: "M51.1", ten: "Thoát vị" }],
                        cdChinh: "M51.1 - Thoát vị",
                        maCdChinh: "M51.1",
                        tenCdChinh: "Thoát vị",
                      },
                    ],
                  },
                })
              );
            }
            if (url.endsWith("/api/his/v1/nb-to-dieu-tri") && method === "PATCH") {
              assert.equal(p088WaveReleased, true);
              return createJsonResponse({ code: 0, data: [{ id: 9903 }] });
            }
            if (url.includes("/nv-lich-su-ky/trinh-ky") && method === "POST") {
              mealSigned = true;
              return createJsonResponse("", 200);
            }
            throw new Error(`Unexpected meal fetch: ${method} ${url}`);
          },
        }
      );

      assert.equal(mealRes.ok, true);
      assert.equal(mealRes.signResult.verified, true);
      assert.equal(mealWaveReleased, true);
      assert.equal(p088WaveReleased, true);
      assert.equal(mealNoiTruCount, 1, "runPreopMeal fresh path must fetch /noi-tru only once");

      // Meal pending-recovery path: overlaps nb-dv-suat-an/tong-hop + noi-tru/{id} and hits /noi-tru once
      const pendingStorage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });
      await writePreopSessionState(
        {
          apiOrigin: HIS_API_ORIGIN,
          patientId: "597314",
          signerNhanVienId: 4586,
          nowMs,
          state: {
            stage: PREOP_STAGES.CARE_CREATED,
            toDieuTriId: 9901,
            pendingMealsByDate: {
              "2026-12-17": {
                toDieuTriId: 9904,
                thoiGianYLenh: "2026-12-17 06:00:00",
                mealOrdered: false,
              },
            },
          },
        },
        pendingStorage
      );
      let pendingNoiTruCount = 0;
      let pendingReleased = false;
      const pendingBarrier = createBarrier(["existingMeal", "noiTru"], () => {
        pendingReleased = true;
      });
      const pendingRes = await runPreopMeal(
        { nbDotDieuTriId: "597314", dateOffset: 1 },
        {
          storage: pendingStorage,
          nowDate,
          nowMs,
          fetchImpl: async (url, init = {}) => {
            if (url.includes("/nb-dv-suat-an/tong-hop")) {
              return pendingBarrier.waitFor("existingMeal", createJsonResponse({ code: 0, data: [] }));
            }
            if (url.includes("/nb-dot-dieu-tri/noi-tru/597314")) {
              pendingNoiTruCount += 1;
              return pendingBarrier.waitFor(
                "noiTru",
                createJsonResponse({
                  code: 0,
                  data: { khoaNbId: 180, dsCdChinh: [{ id: 10, ma: "M51.1", ten: "Thoát vị" }] },
                })
              );
            }
            if (url.includes("/dm-dv-ky-thuat/tong-hop")) {
              assert.equal(pendingReleased, true);
              return createJsonResponse({
                code: 0,
                data: [{ dichVuId: 7001, ma: "PT00.Trưa", ten: "Suất ăn PT00.Trưa" }],
              });
            }
            if (url.includes("/nb-dv-suat-an/tinh-tien")) {
              return createJsonResponse({ code: 0, data: [{}] });
            }
            if (url.endsWith("/api/his/v1/nb-dv-suat-an") && init.method === "POST") {
              return createJsonResponse({ code: 0, data: [{ id: 5502 }] });
            }
            if (url.includes("/nb-dot-dieu-tri/phieu-in/597314")) {
              return createJsonResponse({
                code: 0,
                data: [
                  {
                    maPhieu: TREATMENT_SHEET_FORM_CODE,
                    baoCaoId: TREATMENT_SHEET_REPORT_ID,
                    dsSoPhieu: [
                      {
                        maPhieu: TREATMENT_SHEET_FORM_CODE,
                        baoCaoId: TREATMENT_SHEET_REPORT_ID,
                        soPhieu: 9904,
                        chiDinhTuDichVuId: 9904,
                        trangThai: 10,
                        dsChuKy: [{ chuKySo: 1, nguoiKyId: 4586 }],
                      },
                    ],
                  },
                ],
              });
            }
            if (url.includes("/nb-to-dieu-tri/to-dieu-tri/9904")) {
              return createJsonResponse({ code: 0, data: { dsToDieuTri: [{ id: 9904 }] } });
            }
            throw new Error(`Unexpected pending meal fetch: ${init.method} ${url}`);
          },
        }
      );
      assert.equal(pendingRes.ok, true);
      assert.equal(pendingReleased, true);
      assert.equal(pendingNoiTruCount, 1);

      // Direct signTreatmentSheetP088 returns already_signed without PATCH/POST and fails fast on 401
      const alreadyRes = await signTreatmentSheetP088(
        { patientId: "597314", toDieuTriId: 9905, bearerToken: jwt, signer: { nhanVienId: 4586 } },
        {
          storage,
          fetchImpl: async (url, init = {}) => {
            if (url.includes("/phieu-in/")) {
              return createJsonResponse({
                code: 0,
                data: [
                  {
                    maPhieu: TREATMENT_SHEET_FORM_CODE,
                    baoCaoId: TREATMENT_SHEET_REPORT_ID,
                    dsSoPhieu: [
                      {
                        maPhieu: TREATMENT_SHEET_FORM_CODE,
                        baoCaoId: TREATMENT_SHEET_REPORT_ID,
                        soPhieu: 9905,
                        chiDinhTuDichVuId: 9905,
                        trangThai: 10,
                        dsChuKy: [{ chuKySo: 1, nguoiKyId: 4586 }],
                      },
                    ],
                  },
                ],
              });
            }
            if (url.includes("/to-dieu-tri/9905")) {
              return createJsonResponse({ code: 0, data: { dsToDieuTri: [{ id: 9905 }] } });
            }
            throw new Error(`Should not write when already_signed: ${init.method} ${url}`);
          },
        }
      );
      assert.equal(alreadyRes.ok, true);
      assert.equal(alreadyRes.status, "already_signed");
    });
  });

  describe("2. Mục A 201-First & Consultation Metadata Reuse (PERF-001)", () => {
    it("queries chiDinhTuLoaiDichVu=201 first in autoFillAndSignMucA (2 phieu-in RTTs total) and falls back to 200 only on miss", async () => {
      const jwt = createFakeJwt();
      const storage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });

      const phieuInQueries = [];
      let signed = false;

      const res201 = await autoFillAndSignMucA(
        "603797",
        { ngoaiKhoa: "Bệnh nhân đau cột sống thắt lưng lan chân phải." },
        {
          storage,
          rng: () => 0.5,
          nowDate: new Date(2026, 11, 16, 10, 0, 0),
          fetchImpl: async (url, init = {}) => {
            if (url.includes("/nb-dot-dieu-tri/phieu-in/603797")) {
              const parsed = new URL(url);
              phieuInQueries.push(parsed.searchParams.get("chiDinhTuLoaiDichVu"));
              return createJsonResponse({
                code: 0,
                data: [
                  {
                    maPhieu: MUC_A_FORM_CODE,
                    baoCaoId: MUC_A_REPORT_ID,
                    dsSoPhieu: [
                      {
                        maPhieu: MUC_A_FORM_CODE,
                        baoCaoId: MUC_A_REPORT_ID,
                        trangThai: signed ? 10 : 0,
                        dsChuKy: signed ? [{ chuKySo: 1, nguoiKyId: 4586 }] : [],
                      },
                    ],
                  },
                ],
              });
            }
            if (url.includes("/nb-benh-an-muc-a/603797") && (!init.method || init.method === "GET")) {
              return createJsonResponse({
                code: 0,
                data: {
                  id: 603797,
                  tenNb: "NGUYỄN VĂN A",
                  gioiTinh: 1,
                  ngaySinh: "1980-01-01",
                  lichSuKy: null,
                },
              });
            }
            if (url.includes("/nb-benh-an-muc-a/603797") && init.method === "PUT") {
              return createJsonResponse({
                code: 0,
                data: { id: 603797, tenNb: "NGUYỄN VĂN A" },
              });
            }
            if (url.includes("/nv-lich-su-ky/trinh-ky") && init.method === "POST") {
              signed = true;
              return createJsonResponse("", 200);
            }
            throw new Error(`Unexpected Mục A fetch: ${init.method} ${url}`);
          },
        }
      );

      assert.equal(res201.ok, true);
      assert.deepEqual(phieuInQueries, ["201", "201"]);

      // Also verify fetchPhieuInWithMucBFallback does NOT fall back solely for formMeta when includeMucA && !includeMucB
      const queriesNoFallback = [];
      const meta201Only = await fetchPhieuInWithMucBFallback({
        patientId: "603797",
        apiOrigin: HIS_API_ORIGIN,
        bearerToken: jwt,
        storage,
        includeMucB: false,
        includeMucA: true,
        fetchImpl: async (url) => {
          queriesNoFallback.push(new URL(url).searchParams.get("chiDinhTuLoaiDichVu"));
          return createJsonResponse({
            code: 0,
            data: [
              {
                maPhieu: MUC_A_FORM_CODE,
                baoCaoId: MUC_A_REPORT_ID,
                dsSoPhieu: [{ maPhieu: MUC_A_FORM_CODE, baoCaoId: MUC_A_REPORT_ID }],
              },
            ],
          });
        },
      });
      assert.equal(meta201Only.ok, true);
      assert.ok(meta201Only.mucAMeta);
      assert.deepEqual(queriesNoFallback, ["201"]);

      // Fallback to 200 only when 201 misses P123
      const queriesMiss201 = [];
      const metaFallback = await fetchPhieuInWithMucBFallback({
        patientId: "603797",
        apiOrigin: HIS_API_ORIGIN,
        bearerToken: jwt,
        storage,
        includeMucB: false,
        includeMucA: true,
        fetchImpl: async (url) => {
          const code = new URL(url).searchParams.get("chiDinhTuLoaiDichVu");
          queriesMiss201.push(code);
          return createJsonResponse({
            code: 0,
            data:
              code === "200"
                ? [
                    {
                      maPhieu: MUC_A_FORM_CODE,
                      baoCaoId: MUC_A_REPORT_ID,
                      dsSoPhieu: [{ maPhieu: MUC_A_FORM_CODE, baoCaoId: MUC_A_REPORT_ID }],
                    },
                  ]
                : [],
          });
        },
      });
      assert.equal(metaFallback.ok, true);
      assert.ok(metaFallback.mucAMeta);
      assert.deepEqual(queriesMiss201, ["201", "200"]);
    });

    it("propagates consultationRecord metadata in signConsultationExtract and skips duplicate GET /nb-bien-ban-hoi-chan/{cid} + blocking enrichment", async () => {
      const jwt = createFakeJwt();
      const sessionStorage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });
      const localStorage = createSpyStorage();

      let consultationDetailCalls = 0;
      let dotDieuTriCalls = 0;
      let signed = false;

      const signRes = await signConsultationExtract(
        { consultationId: "701122" },
        {
          storage: sessionStorage,
          localStorage,
          fetchImpl: async (url, init = {}) => {
            if (url.includes("/nb-bien-ban-hoi-chan/701122")) {
              consultationDetailCalls += 1;
              return createJsonResponse({
                code: 0,
                data: {
                  id: 701122,
                  nbDotDieuTriId: 604362,
                  maHoSo: "261200999",
                  tenNb: "NGUYỄN VĂN B",
                  chuTri: { id: 1207, ma: "VD01207", ten: "Vũ Văn Cường" },
                },
              });
            }
            if (url.includes("/nb-dot-dieu-tri/604362")) {
              dotDieuTriCalls += 1;
              return createJsonResponse({ code: 0, data: { id: 604362 } });
            }
            if (url.includes("/nb-dot-dieu-tri/phieu-in/604362")) {
              return createJsonResponse({
                code: 0,
                data: [
                  {
                    maBaoCao: "trich_bien_ban",
                    maPhieu: "P205",
                    baoCaoId: 41,
                    dsSoPhieu: [
                      {
                        maBaoCao: "trich_bien_ban",
                        maPhieu: "P205",
                        baoCaoId: 41,
                        trangThai: signed ? 10 : 0,
                        lichSuKyId: signed ? 88001 : null,
                        dsChuKy: signed ? [{ chuKySo: 1, nguoiKyId: 4586, trangThai: 10 }] : [],
                      },
                    ],
                  },
                ],
              });
            }
            if (url.includes("/nb-bien-ban-hoi-chan/trich-bien-ban")) {
              return createJsonResponse({ code: 0, data: [{ id: 91002 }] });
            }
            if (url.includes("/nv-lich-su-ky/trinh-ky") && init.method === "POST") {
              signed = true;
              return createJsonResponse("", 200);
            }
            throw new Error(`Unexpected consultation fetch: ${init.method} ${url}`);
          },
        }
      );

      assert.equal(signRes.ok, true);
      assert.equal(consultationDetailCalls, 1);
      assert.equal(dotDieuTriCalls, 0);
      assert.equal(signRes.data.enqueuedL2, true);
      assert.equal(signRes.data.queueLength, 1);
      assert.deepEqual(signRes.data.chair, {
        id: 1207,
        code: "VD01207",
        name: "Vũ Văn Cường",
      });

      const qState = await getP205L2QueueState({}, { localStorage });
      assert.equal(qState.data.queue.length, 1);
      assert.equal(qState.data.queue[0].maHoSo, "261200999");
      assert.equal(qState.data.queue[0].patientName, "NGUYỄN VĂN B");
      assert.equal(qState.data.queue[0].chairCode, "VD01207");
    });
  });

  describe("3. Single-Auth Consultation Flow (PERF-013, D3)", () => {
    function countTokenReads(storage) {
      const tokenKey = getBearerTokenStorageKey(HIS_API_ORIGIN);
      return storage._stats.getCalls.filter((keys) => {
        const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : [];
        return list.includes(tokenKey);
      }).length;
    }

    it("reads bearer token from storage.session strictly once per consultation RPC and preserves uncached readBearerToken (D3)", async () => {
      const jwt = createFakeJwt();
      const ctxStorage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });

      const ctxRes = await getConsultationContext(
        {
          consultationId: "701122",
          settings: { ...DEFAULT_SETTINGS, consultationSecretaryCode: "" },
        },
        {
          storage: ctxStorage,
          fetchImpl: async (url) => {
            if (url.includes("/nb-bien-ban-hoi-chan/701122")) {
              return createJsonResponse({ code: 0, data: { id: 701122, nbDotDieuTriId: 604362 } });
            }
            if (url.includes("/nb-dot-dieu-tri/noi-tru/604362")) {
              return createJsonResponse({
                code: 0,
                data: { gioiTinh: 1, ngaySinh: "1985-01-01", tenKhoaNb: "Khoa Cột sống", khoaNbVietTat: "CS" },
              });
            }
            if (url.includes("/dm-nhan-vien/tong-hop")) {
              return createJsonResponse({
                code: 0,
                data: [{ id: 4586, ma: "BS_KIEM_THU", ten: "BS Kiem Thu" }],
              });
            }
            throw new Error(`Unexpected URL: ${url}`);
          },
        }
      );
      assert.equal(ctxRes.ok, true);
      assert.equal(countTokenReads(ctxStorage), 1, "getConsultationContext must read token once");

      // signConsultationExtract falling back to getConsultationExtractStatus when explicit cid has no P205
      const signStorage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });
      const localStorage = createSpyStorage();
      let signed = false;

      const signRes = await signConsultationExtract(
        { consultationId: "701122" },
        {
          storage: signStorage,
          localStorage,
          fetchImpl: async (url, init = {}) => {
            if (url.includes("/nb-bien-ban-hoi-chan/701122")) {
              return createJsonResponse({ code: 0, data: { id: 701122, nbDotDieuTriId: 604362 } });
            }
            if (url.includes("chiDinhTuDichVuId=701122")) {
              return createJsonResponse({ code: 0, data: [] });
            }
            if (url.includes("/nb-bien-ban-hoi-chan?page=0")) {
              return createJsonResponse({
                code: 0,
                data: [
                  {
                    id: 701123,
                    thoiGianThucHien: "2026-12-16T08:00:00+07:00",
                    chuTri: { id: 1207, ma: "VD01207", ten: "Vũ Văn Cường" },
                    maHoSo: "261200888",
                    tenNb: "TRẦN THỊ C",
                  },
                ],
              });
            }
            if (url.includes("chiDinhTuDichVuId=701123")) {
              return createJsonResponse({
                code: 0,
                data: [
                  {
                    maBaoCao: "trich_bien_ban",
                    maPhieu: "P205",
                    baoCaoId: 41,
                    dsSoPhieu: [
                      {
                        maBaoCao: "trich_bien_ban",
                        maPhieu: "P205",
                        baoCaoId: 41,
                        trangThai: signed ? 10 : 0,
                        lichSuKyId: signed ? 88002 : null,
                        dsChuKy: signed ? [{ chuKySo: 1, nguoiKyId: 4586, trangThai: 10 }] : [],
                      },
                    ],
                  },
                ],
              });
            }
            if (url.includes("/nb-bien-ban-hoi-chan/trich-bien-ban")) {
              return createJsonResponse({ code: 0, data: [{ id: 91003 }] });
            }
            if (url.includes("/nv-lich-su-ky/trinh-ky") && init.method === "POST") {
              signed = true;
              return createJsonResponse("", 200);
            }
            throw new Error(`Unexpected URL: ${url}`);
          },
        }
      );
      assert.equal(signRes.ok, true);
      assert.equal(countTokenReads(signStorage), 1, "signConsultationExtract must read token once");

      // D3: readBearerToken() must NOT blind-cache reads when storage is mutated directly
      const tokenA = createFakeJwt({ sub: "USER_A" });
      const tokenB = createFakeJwt({ sub: "USER_B" });
      const d3Storage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: tokenA,
      });
      assert.equal(await readBearerToken(d3Storage, HIS_API_ORIGIN), tokenA);
      d3Storage._map.set(getBearerTokenStorageKey(HIS_API_ORIGIN), tokenB);
      assert.equal(await readBearerToken(d3Storage, HIS_API_ORIGIN), tokenB);
    });
  });

  describe("4. 1-IPC Cache Overwrite, Coalesced 401 Eviction & 403 Non-Eviction (PERF-026, D2)", () => {
    it("overwrites expired Tier-2 cache in 1 storage.set (0 remove) on success, and removes on failed/unauthenticated refresh", async () => {
      const cacheKey = `${STORAGE_KEYS.STAFF_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}`;
      const now = 1_797_000_000_000;

      // Case A: Expired Tier-2 + successful refresh -> 0 remove, 1 set
      const okStorage = createSpyStorage({
        [cacheKey]: { data: [{ id: 1 }], expiresAt: now - 1000 },
      });
      const okRes = await fetchWithTwoTierCache({
        storage: okStorage,
        cacheKey,
        apiOrigin: HIS_API_ORIGIN,
        bearerToken: "tok-1",
        nowMs: now,
        fetcher: async () => ({ ok: true, data: [{ id: 2 }] }),
      });
      assert.equal(okRes.ok, true);
      assert.deepEqual(okRes.data, [{ id: 2 }]);
      assert.equal(okStorage._stats.removeCalls.length, 0);
      assert.equal(okStorage._stats.setCalls.length, 1);
      assert.deepEqual(okStorage._map.get(cacheKey).data, [{ id: 2 }]);

      // Case B: Expired Tier-2 + failed refresh -> 1 remove, 0 set
      const failStorage = createSpyStorage({
        [cacheKey]: { data: [{ id: 1 }], expiresAt: now - 1000 },
      });
      const failRes = await fetchWithTwoTierCache({
        storage: failStorage,
        cacheKey,
        apiOrigin: HIS_API_ORIGIN,
        bearerToken: "tok-1",
        nowMs: now,
        fetcher: async () => ({ ok: false, code: "API_ERROR" }),
      });
      assert.equal(failRes.ok, false);
      assert.equal(failStorage._stats.removeCalls.length, 1);
      assert.equal(failStorage._stats.setCalls.length, 0);
      assert.equal(failStorage._map.has(cacheKey), false);

      // Case C: Expired Tier-2 + missing token -> 1 remove, 0 set
      const noTokStorage = createSpyStorage({
        [cacheKey]: { data: [{ id: 1 }], expiresAt: now - 1000 },
      });
      const noTokRes = await fetchWithTwoTierCache({
        storage: noTokStorage,
        cacheKey,
        apiOrigin: HIS_API_ORIGIN,
        bearerToken: null,
        nowMs: now,
        fetcher: async () => {
          throw new Error("Should not fetch without token");
        },
      });
      assert.equal(noTokRes.ok, false);
      assert.equal(noTokRes.code, "NO_TOKEN");
      assert.equal(noTokStorage._stats.removeCalls.length, 1);
      assert.equal(noTokStorage._stats.setCalls.length, 0);
      assert.equal(noTokStorage._map.has(cacheKey), false);
    });

    it("coalesces 3 simultaneous 401 responses into 1 clearBearerToken scan & 1 batched remove while preserving other origin", async () => {
      const jwt = createFakeJwt();
      const vduhJwt = createFakeJwt({ sub: "VDUH_USER" });
      const permKey = `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}::3`;
      const vduhPermKey = `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_VDUH_API_ORIGIN}::3`;

      const storage = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
        [permKey]: { data: LOGIN_CATALOG, expiresAt: Date.now() + 60_000 },
        [getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN)]: vduhJwt,
        [vduhPermKey]: { data: LOGIN_CATALOG, expiresAt: Date.now() + 60_000 },
      });

      const res = await getReferralStatus("587722", {
        storage,
        apiOrigin: HIS_API_ORIGIN,
        webOrigin: HIS_WEB_ORIGIN,
        fetchImpl: async () => createJsonResponse({ message: "Unauthorized" }, 401),
      });

      assert.equal(res.ok, false);
      assert.equal(res.code, "UNAUTHORIZED");
      assert.equal(storage._stats.getKeysCalls, 1, "Concurrent 401s must coalesce to 1 getKeys scan");
      assert.equal(storage._stats.removeCalls.length, 1, "Concurrent 401s must coalesce to 1 batched remove");
      assert.equal(storage._map.has(getBearerTokenStorageKey(HIS_API_ORIGIN)), false);
      assert.equal(storage._map.has(permKey), false);
      assert.equal(storage._map.get(getBearerTokenStorageKey(HIS_VDUH_API_ORIGIN)), vduhJwt);
      assert.ok(storage._map.has(vduhPermKey));

      // Also verify direct concurrent clearBearerToken() calls coalesce
      const storage2 = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });
      await Promise.all([
        clearBearerToken(storage2, HIS_API_ORIGIN),
        clearBearerToken(storage2, HIS_API_ORIGIN),
        clearBearerToken(storage2, HIS_API_ORIGIN),
      ]);
      assert.equal(storage2._stats.getKeysCalls, 1);
      assert.equal(storage2._stats.removeCalls.length, 1);

      // And 3 simultaneous 401s in loadPatientClinicalContext
      const storage3 = createSpyStorage({
        [getBearerTokenStorageKey(HIS_API_ORIGIN)]: jwt,
      });
      const clinicalRes = await loadPatientClinicalContext({
        patientId: "597314",
        apiOrigin: HIS_API_ORIGIN,
        bearerToken: jwt,
        storage: storage3,
        fetchImpl: async () => createJsonResponse({ message: "Unauthorized" }, 401),
      });
      assert.equal(clinicalRes.ok, false);
      assert.equal(clinicalRes.code, "UNAUTHORIZED");
      assert.equal(storage3._stats.getKeysCalls, 1);
      assert.equal(storage3._stats.removeCalls.length, 1);
    });

    it("returns FORBIDDEN on HTTP 403 across cover-sheet, his-api-service, and preop-service without evicting token or catalogs (D2)", async () => {
      const jwt = createFakeJwt();
      const tokenKey = getBearerTokenStorageKey(HIS_API_ORIGIN);
      const staffKey = getStaffCatalogStorageKey(HIS_API_ORIGIN);
      const permKey = `${STORAGE_KEYS.PERMISSION_CATALOG_ORIGIN_PREFIX}${HIS_API_ORIGIN}::${COVER_SHEET_LEVEL2_PERMISSION_ID}`;

      const storage = createSpyStorage({
        [tokenKey]: jwt,
        [staffKey]: { data: [{ id: 1, ma: "A", ten: "B" }], expiresAt: Date.now() + 60_000 },
        [permKey]: { data: KCV_CATALOG, expiresAt: Date.now() + 60_000 },
      });

      // 1) cover-sheet-service requestHisApi with JSON message
      const api403Json = await requestHisApi({
        storage,
        bearerToken: jwt,
        apiOrigin: HIS_API_ORIGIN,
        url: `${HIS_API_ORIGIN}/api/his/v1/test`,
        fetchImpl: async () => createJsonResponse({ message: "Không có quyền QK003" }, 403),
      });
      assert.equal(api403Json.ok, false);
      assert.equal(api403Json.code, "FORBIDDEN");
      assert.equal(api403Json.status, 403);
      assert.equal(api403Json.message, "Không có quyền QK003");
      assert.equal(storage._map.get(tokenKey), jwt);
      assert.ok(storage._map.has(permKey));

      // 2) cover-sheet-service requestHisApi with empty body -> defaultPermissionMessage
      const api403Empty = await requestHisApi({
        storage,
        bearerToken: jwt,
        apiOrigin: HIS_API_ORIGIN,
        url: `${HIS_API_ORIGIN}/api/his/v1/test`,
        defaultPermissionMessage: "Thiếu quyền ký mặc định.",
        fetchImpl: async () => createJsonResponse("", 403),
      });
      assert.equal(api403Empty.code, "FORBIDDEN");
      assert.equal(api403Empty.message, "Thiếu quyền ký mặc định.");
      assert.equal(storage._map.get(tokenKey), jwt);

      // 3) his-api-service fetchLatestSurgery & fetchStaffDirectory on 403
      const surg403 = await fetchLatestSurgery("587722", {
        storage,
        apiOrigin: HIS_API_ORIGIN,
        fetchImpl: async () => createJsonResponse("", 403),
      });
      assert.equal(surg403.ok, false);
      assert.equal(surg403.code, "FORBIDDEN");
      assert.equal(surg403.status, 403);
      assert.equal(storage._map.get(tokenKey), jwt);

      const staff403 = await fetchStaffDirectory({
        storage,
        apiOrigin: HIS_API_ORIGIN,
        forceRefresh: true,
        fetchImpl: async () => createJsonResponse("", 403),
      });
      assert.equal(staff403.ok, false);
      assert.equal(staff403.code, "FORBIDDEN");
      assert.equal(staff403.status, 403);
      assert.equal(storage._map.get(tokenKey), jwt);
      assert.ok(storage._map.has(staffKey));

      // 4) preop-service resolvePatientDiagnosisWithLazyFallback fails closed on 403 without falling through
      let coverSheetFetches = 0;
      const diag403 = await resolvePatientDiagnosisWithLazyFallback({
        patientId: "597314",
        clinicalContext: { sameWardSheets: [], noiTruDetail: {}, sheetsFilteredByKhoa: true },
        apiOrigin: HIS_API_ORIGIN,
        bearerToken: jwt,
        storage,
        fetchImpl: async (url) => {
          if (url.includes("/nb-to-dieu-tri/tong-hop")) {
            return createJsonResponse({ message: "Forbidden" }, 403);
          }
          if (url.includes("/nb-benh-an-to-bia/")) {
            coverSheetFetches += 1;
            return createJsonResponse({ code: 0, data: {} });
          }
          throw new Error(`Unexpected URL: ${url}`);
        },
      });
      assert.equal(diag403.ok, false);
      assert.equal(diag403.code, "FORBIDDEN");
      assert.equal(diag403.status, 403);
      assert.equal(coverSheetFetches, 0, "403 must fail closed without falling through to Stage 3");
      assert.equal(storage._map.get(tokenKey), jwt);
      assert.equal(storage._stats.removeCalls.length, 0);
    });
  });

  describe("5. Background Static Security & Bundle Invariant", () => {
    it("contains zero eval, new Function, or dynamic import() across extension/src/background/*", () => {
      const files = fs.readdirSync(BG_DIR).filter((name) => name.endsWith(".js"));
      assert.ok(files.length >= 6);
      for (const file of files) {
        const source = fs.readFileSync(path.join(BG_DIR, file), "utf8");
        assert.equal(/\beval\s*\(/.test(source), false, `${file} must not use eval()`);
        assert.equal(/\bnew\s+Function\s*\(/.test(source), false, `${file} must not use new Function()`);
        assert.equal(/\bimport\s*\(/.test(source), false, `${file} must not use dynamic import()`);
      }
    });
  });
});
