import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { HIS_API_ORIGIN, HIS_WEB_ORIGIN } from "../src/shared/constants.js";
import { writeBearerToken } from "../src/background/his-api-service.js";
import {
  getConsultationExtractStatus,
  signConsultationExtract,
} from "../src/background/consultation-service.js";
import { computeConsultationExtractDisplay } from "../src/shared/ui-helpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function createFakeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

function createMemoryStorage() {
  const store = new Map();
  return {
    async get(key) {
      if (typeof key === "string") {
        return { [key]: store.get(key) };
      }
      if (Array.isArray(key)) {
        const out = {};
        for (const k of key) out[k] = store.get(k);
        return out;
      }
      return Object.fromEntries(store.entries());
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) store.set(k, v);
    },
    async remove(key) {
      const keys = Array.isArray(key) ? key : [key];
      for (const k of keys) store.delete(k);
    },
  };
}

async function seedAuthToken(storage, token, apiOrigin = HIS_API_ORIGIN) {
  await writeBearerToken(storage, token, apiOrigin);
}

function makeJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function buildPhieuInPayload({
  consultationId = "135169",
  includeP205 = true,
  signed = false,
  signerName = "BS. Nguyễn Văn A",
  signerId = 11152,
  lichSuKyId = 3419858,
} = {}) {
  const data = [
    {
      id: 501,
      ma: "P207",
      maBaoCao: "EMR_BA320",
      dsSoPhieu: [],
    },
  ];
  if (includeP205) {
    data.push({
      id: 41,
      ma: "P205",
      ten: "Trích biên bản hội chẩn",
      maManHinh: "023",
      maViTri: "02301",
      baoCaoId: 41,
      maBaoCao: "trich_bien_ban",
      dsSoPhieu: [
        {
          id: signed ? lichSuKyId : null,
          lichSuKyId: signed ? lichSuKyId : null,
          soPhieu: Number(consultationId),
          trangThai: signed ? 10 : 0,
          quyenKyTiepTheoId: signed ? null : 3,
          dsChuKy: signed
            ? [
                {
                  id: lichSuKyId,
                  chuKySo: 1,
                  trangThai: 10,
                  tenNguoiKy: signerName,
                  nguoiKyId: signerId,
                },
              ]
            : [],
        },
      ],
    });
  }
  return { code: 0, data };
}

describe("v5.5 Phase 01: Direct P205 Consultation Lookup & Always-Visible Inline View-Model", () => {
  const nowMs = Date.parse("2026-12-03T19:30:00+07:00");
  const validJwt = createFakeJwt({
    nhanVienId: 11152,
    user_name: "BM090",
    full_name: "Lê Văn Bình",
    exp: Math.floor(nowMs / 1000) + 3600,
  });

  it("1. Direct consultationId fast-path handles unsigned, signed, auth errors, and fallback to list scan", async () => {
    // 1a. Unsigned P205 -> 1 RTT phieu-in, 0 list calls
    {
      const storage = createMemoryStorage();
      await seedAuthToken(storage, validJwt);
      const urls = [];
      const fetchImpl = async (url) => {
        urls.push(url);
        if (url.includes("/nb-bien-ban-hoi-chan?")) {
          throw new Error("Should not call list endpoint when direct P205 exists");
        }
        return makeJsonResponse(buildPhieuInPayload({ consultationId: "135169", signed: false }));
      };

      const res = await getConsultationExtractStatus(
        { nbDotDieuTriId: "597314", consultationId: "135169" },
        { fetchImpl, storage, nowMs }
      );
      assert.equal(res.ok, true);
      assert.equal(urls.length, 1);
      assert.match(
        urls[0],
        /\/api\/his\/v1\/nb-dot-dieu-tri\/phieu-in\/597314\?maManHinh=023&maViTri=02301&chiDinhTuDichVuId=135169$/
      );
      assert.equal(res.data.patientId, "597314");
      assert.equal(res.data.hasConsultations, true);
      assert.equal(res.data.hasUnsignedExtract, true);
      assert.equal(res.data.allSigned, false);
      assert.equal(res.data.targetConsultation?.id, "135169");
      assert.equal(res.data.latestConsultation?.id, "135169");
      assert.equal(res.data.consultations.length, 1);
      assert.equal(res.data.totalConsultationsCount, 1);
      assert.equal(res.data.currentSigner?.nhanVienId, 11152);
    }

    // 1b. Signed P205 -> 1 RTT phieu-in, 0 list calls
    {
      const storage = createMemoryStorage();
      await seedAuthToken(storage, validJwt);
      const urls = [];
      const fetchImpl = async (url) => {
        urls.push(url);
        return makeJsonResponse(
          buildPhieuInPayload({
            consultationId: "135169",
            signed: true,
            signerName: "Lê Văn Bình",
          })
        );
      };

      const res = await getConsultationExtractStatus(
        { nbDotDieuTriId: "597314", consultationId: "135169" },
        { fetchImpl, storage, nowMs }
      );
      assert.equal(res.ok, true);
      assert.equal(urls.length, 1);
      assert.equal(res.data.hasConsultations, true);
      assert.equal(res.data.hasUnsignedExtract, false);
      assert.equal(res.data.allSigned, true);
      assert.equal(res.data.targetConsultation, null);
      assert.equal(res.data.latestConsultation?.signed, true);
      assert.equal(res.data.latestConsultation?.signerName, "Lê Văn Bình");
    }

    // 1c. Auth errors (NO_TOKEN & 401 UNAUTHORIZED) propagate immediately without fallback
    {
      const emptyStorage = createMemoryStorage();
      const noTokenRes = await getConsultationExtractStatus(
        { nbDotDieuTriId: "597314", consultationId: "135169" },
        { fetchImpl: async () => { throw new Error("Must not fetch"); }, storage: emptyStorage, nowMs }
      );
      assert.equal(noTokenRes.ok, false);
      assert.equal(noTokenRes.code, "NO_TOKEN");

      const storage = createMemoryStorage();
      await seedAuthToken(storage, validJwt);
      const urls = [];
      const unauthRes = await getConsultationExtractStatus(
        { nbDotDieuTriId: "597314", consultationId: "135169" },
        {
          fetchImpl: async (url) => {
            urls.push(url);
            return makeJsonResponse({ code: 401, message: "Unauthorized" }, 401);
          },
          storage,
          nowMs,
        }
      );
      assert.equal(unauthRes.ok, false);
      assert.equal(unauthRes.code, "UNAUTHORIZED");
      assert.equal(urls.length, 1);
    }

    // 1d. Fallback to list scan when direct phieu-in lacks P205
    {
      const storage = createMemoryStorage();
      await seedAuthToken(storage, validJwt);
      const urls = [];
      const fetchImpl = async (url) => {
        urls.push(url);
        if (url.includes("chiDinhTuDichVuId=135169")) {
          return makeJsonResponse(buildPhieuInPayload({ consultationId: "135169", includeP205: false }));
        }
        if (url.includes("/nb-bien-ban-hoi-chan?")) {
          return makeJsonResponse({
            code: 0,
            data: [{ id: 135100, thoiGianThucHien: "2026-12-03T10:00:00+07:00" }],
          });
        }
        if (url.includes("chiDinhTuDichVuId=135100")) {
          return makeJsonResponse(buildPhieuInPayload({ consultationId: "135100", signed: false }));
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const res = await getConsultationExtractStatus(
        { nbDotDieuTriId: "597314", consultationId: "135169" },
        { fetchImpl, storage, nowMs }
      );
      assert.equal(res.ok, true);
      assert.equal(urls.length, 3);
      assert.equal(res.data.hasConsultations, true);
      assert.equal(res.data.hasUnsignedExtract, true);
      assert.equal(res.data.targetConsultation?.id, "135100");
    }
  });

  it("2. Standard patient-only getConsultationExtractStatus preserves hybrid 1-first + parallel tail scan", async () => {
    const storage = createMemoryStorage();
    await seedAuthToken(storage, validJwt);

    // 2a. Empty list -> hasConsultations: false
    {
      const urls = [];
      const res = await getConsultationExtractStatus("587722", {
        fetchImpl: async (url) => {
          urls.push(url);
          return makeJsonResponse({ code: 0, data: [] });
        },
        storage,
        nowMs,
      });
      assert.equal(res.ok, true);
      assert.equal(urls.length, 1);
      assert.equal(res.data.hasConsultations, false);
      assert.equal(res.data.hasUnsignedExtract, false);
    }

    // 2b. Latest signed, older unsigned -> 1 list + 1st phieu-in + parallel tail
    {
      const urls = [];
      const res = await getConsultationExtractStatus("587722", {
        fetchImpl: async (url) => {
          urls.push(url);
          if (url.includes("/nb-bien-ban-hoi-chan?")) {
            return makeJsonResponse({
              code: 0,
              data: [
                { id: 134593, thoiGianThucHien: "2026-12-02T18:42:17+07:00" },
                { id: 132074, thoiGianThucHien: "2026-12-01T10:00:00+07:00" },
              ],
            });
          }
          if (url.includes("chiDinhTuDichVuId=134593")) {
            return makeJsonResponse(buildPhieuInPayload({ consultationId: "134593", signed: true }));
          }
          if (url.includes("chiDinhTuDichVuId=132074")) {
            return makeJsonResponse(buildPhieuInPayload({ consultationId: "132074", signed: false }));
          }
          throw new Error(`Unexpected URL: ${url}`);
        },
        storage,
        nowMs,
      });
      assert.equal(res.ok, true);
      assert.equal(urls.length, 3);
      assert.equal(res.data.targetConsultation?.id, "132074");
      assert.equal(res.data.latestConsultation?.id, "134593");
      assert.equal(res.data.totalConsultationsCount, 2);
    }
  });

  it("3. signConsultationExtract executes gan-ki-trich-bien-ban-HC sequence, idempotency, and in-flight dedup", async () => {
    // 3a. Full 1-click flow + concurrent in-flight dedup
    {
      const storage = createMemoryStorage();
      await seedAuthToken(storage, validJwt);
      const calls = [];
      let signedNow = false;
      let trinhKyCalls = 0;

      const fetchImpl = async (url, init = {}) => {
        calls.push({ url, method: init.method || "GET", headers: init.headers || {}, body: init.body });
        if (url.includes("/phieu-in/597314")) {
          return makeJsonResponse(
            buildPhieuInPayload({
              consultationId: "135169",
              signed: signedNow,
              signerName: "Lê Văn Bình",
            })
          );
        }
        if (url.includes("/nb-bien-ban-hoi-chan/trich-bien-ban?id=135169&maBaoCao=trich_bien_ban")) {
          assert.equal(
            init.headers?.uri,
            `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/135169`
          );
          return makeJsonResponse({ code: 0, data: [{ id: 30016143 }] });
        }
        if (url.endsWith("/api/his/v1/nv-lich-su-ky/trinh-ky")) {
          trinhKyCalls += 1;
          const body = JSON.parse(init.body);
          assert.deepEqual(body, {
            baoCaoDaInId: 30016143,
            trinhKyVaiTroId: null,
            nguoiKyId: 11152,
          });
          assert.equal(
            init.headers?.uri,
            `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/135169`
          );
          signedNow = true;
          return makeJsonResponse({ code: 0, data: { id: 3419858 } });
        }
        if (url.includes("/api/his/v1/nb-dot-dieu-tri/597314")) {
          return makeJsonResponse({
            code: 0,
            data: { id: 597314, tenNb: "BN TEST", maHoSo: "26120001" },
          });
        }
        if (url.includes("/api/his/v1/nb-bien-ban-hoi-chan/135169")) {
          return makeJsonResponse({
            code: 0,
            data: {
              id: 135169,
              chuTriId: 4564,
              chuTri: { id: 4564, ma: "BM055", ten: "Đinh Ngọc Sơn" },
            },
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const inFlightMap = new Map();
      const [res1, res2] = await Promise.all([
        signConsultationExtract(
          { nbDotDieuTriId: "597314", consultationId: "135169" },
          { fetchImpl, storage, nowMs, inFlightMap }
        ),
        signConsultationExtract(
          { nbDotDieuTriId: "597314", consultationId: "135169" },
          { fetchImpl, storage, nowMs, inFlightMap }
        ),
      ]);

      assert.equal(res1, res2);
      assert.equal(res1.ok, true);
      assert.equal(res1.status, "assigned");
      assert.equal(res1.verified, true);
      assert.equal(res1.data.baoCaoDaInId, 30016143);
      assert.equal(res1.data.consultationId, "135169");
      assert.equal(trinhKyCalls, 1);
      const coreSigningCalls = calls.filter(
        (c) =>
          c.url.includes("/phieu-in/") ||
          c.url.includes("/nb-bien-ban-hoi-chan/trich-bien-ban") ||
          c.url.endsWith("/nv-lich-su-ky/trinh-ky")
      );
      assert.equal(coreSigningCalls.length, 4);
      assert.equal(
        calls.some((c) => c.url.includes("/nb-bien-ban-hoi-chan?")),
        false
      );
      assert.equal(inFlightMap.size, 0);
    }

    // 3b. Already signed -> idempotent already_signed without trinh-ky POST
    {
      const storage = createMemoryStorage();
      await seedAuthToken(storage, validJwt);
      const fetchImpl = async (url) => {
        if (url.includes("chiDinhTuDichVuId=135169")) {
          return makeJsonResponse(
            buildPhieuInPayload({ consultationId: "135169", signed: true, signerName: "Lê Văn Bình" })
          );
        }
        if (url.includes("/nb-bien-ban-hoi-chan?")) {
          return makeJsonResponse({
            code: 0,
            data: [{ id: 135169, thoiGianThucHien: "2026-12-03T18:00:00+07:00" }],
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const res = await signConsultationExtract(
        { nbDotDieuTriId: "597314", consultationId: "135169" },
        { fetchImpl, storage, nowMs }
      );
      assert.equal(res.ok, true);
      assert.equal(res.status, "already_signed");
      assert.equal(res.data.signed, true);
    }
  });

  it("4. computeConsultationExtractDisplay covers all 6 states + busy transitions and ui-helpers.js remains pure", () => {
    // 4a. Unchecked default (1-click enabled)
    const unchecked = computeConsultationExtractDisplay();
    assert.deepEqual(unchecked, {
      showSignButton: true,
      canSign: true,
      busy: false,
      badgeText: "Chưa kiểm tra",
      badgeTone: "badge-muted",
      infoText: "Chưa kiểm tra Biên bản hội chẩn (P205)",
      buttonText: "Gán ký",
      buttonTitle: "Gán ký trực tiếp Trích biên bản hội chẩn (P205) không cần kiểm tra trước",
      level1DigitallySigned: false,
      level2Signed: false,
      canEnqueueL2: false,
      inQueue: false,
      chairDisplay: null,
    });

    const uncheckedBusy = computeConsultationExtractDisplay({ busy: true });
    assert.equal(uncheckedBusy.showSignButton, true);
    assert.equal(uncheckedBusy.canSign, false);
    assert.equal(uncheckedBusy.busy, true);
    assert.equal(uncheckedBusy.buttonText, "Đang ký...");

    // 4b. Loading
    const loading = computeConsultationExtractDisplay({ loading: true });
    assert.equal(loading.showSignButton, true);
    assert.equal(loading.canSign, false);
    assert.equal(loading.badgeText, "Đang kiểm tra...");
    assert.equal(loading.badgeTone, "badge-muted");
    assert.equal(loading.buttonText, "Gán ký");
    assert.equal(loading.buttonTitle, "Đang kiểm tra trạng thái Trích biên bản hội chẩn (P205)...");

    // 4c. Confirmed no consultations
    const noConsults = computeConsultationExtractDisplay({
      checked: true,
      hasConsultations: false,
    });
    assert.equal(noConsults.showSignButton, true);
    assert.equal(noConsults.canSign, false);
    assert.equal(noConsults.badgeText, "Chưa có BBHC");
    assert.equal(noConsults.badgeTone, "badge-muted");
    assert.equal(noConsults.buttonText, "Gán ký");
    assert.equal(
      noConsults.buttonTitle,
      "Bệnh nhân chưa có Biên bản hội chẩn để gán ký (P205)"
    );

    // 4d. Unsigned + busy
    const unsigned = computeConsultationExtractDisplay({
      checked: true,
      hasConsultations: true,
      hasUnsignedExtract: true,
      targetConsultation: { id: "135169" },
    });
    assert.equal(unsigned.showSignButton, true);
    assert.equal(unsigned.canSign, true);
    assert.equal(unsigned.badgeText, "Chưa gán ký");
    assert.equal(unsigned.badgeTone, "badge-warn");
    assert.equal(unsigned.buttonText, "Gán ký");
    assert.equal(unsigned.buttonTitle, "Gán ký Trích biên bản hội chẩn (P205)");

    const unsignedBusy = computeConsultationExtractDisplay({
      checked: true,
      hasConsultations: true,
      hasUnsignedExtract: true,
      busy: true,
    });
    assert.equal(unsignedBusy.canSign, false);
    assert.equal(unsignedBusy.buttonText, "Đang ký...");

    // 4e. All signed
    const signed = computeConsultationExtractDisplay({
      checked: true,
      hasConsultations: true,
      hasUnsignedExtract: false,
      latestConsultation: { signerName: "Lê Văn Bình" },
    });
    assert.equal(signed.showSignButton, true);
    assert.equal(signed.canSign, false);
    assert.equal(signed.badgeText, "Đã gán ký");
    assert.equal(signed.badgeTone, "badge-ok");
    assert.equal(signed.buttonText, "Gán ký");
    assert.equal(signed.buttonTitle, "Trích biên bản hội chẩn (P205) đã được gán ký");

    // 4f. Error + busy (recoverable 1-click sign allowed)
    const err = computeConsultationExtractDisplay({
      checked: true,
      error: "Lỗi mạng",
    });
    assert.equal(err.showSignButton, true);
    assert.equal(err.canSign, true);
    assert.equal(err.badgeText, "Lỗi kiểm tra");
    assert.equal(err.badgeTone, "badge-warn");
    assert.equal(err.buttonText, "Gán ký");
    assert.equal(
      err.buttonTitle,
      "Thử gán ký trực tiếp Trích biên bản hội chẩn (P205)"
    );

    const errBusy = computeConsultationExtractDisplay({
      checked: true,
      error: "Lỗi mạng",
      busy: true,
    });
    assert.equal(errBusy.canSign, false);
    assert.equal(errBusy.buttonText, "Đang ký...");

    // 4g. Static purity check on ui-helpers.js
    const uiHelpersSrc = fs.readFileSync(
      path.join(ROOT_DIR, "src/shared/ui-helpers.js"),
      "utf8"
    );
    const nonCommentLines = uiHelpersSrc
      .split("\n")
      .filter((line) => !line.trim().startsWith("*") && !line.trim().startsWith("//"))
      .join("\n");
    assert.equal(/\b(window|document)\b/.test(nonCommentLines), false);
    assert.equal(/\bchrome\./.test(nonCommentLines), false);
  });
});
