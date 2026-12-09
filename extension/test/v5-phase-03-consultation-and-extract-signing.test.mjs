import "./setup.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_CONSULTATION_STAFF,
  EXTRACT_FORM_CODE,
  EXTRACT_PHIEU_IN_QUERY,
  EXTRACT_REPORT_CODE,
  EXTRACT_REPORT_ID,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
} from "../src/shared/constants.js";
import {
  buildConsultationAutofillPayload,
  buildExtractTrinhKyPayload,
  CONSULTATION_FIELD_SPECS,
  CONSULTATION_SELECT_DEFAULTS,
  CONSULTATION_TEXT_TEMPLATES,
  EXTRACT_MINUTES_SPEC,
  extractBaoCaoDaInIdFromTrichBienBan,
  extractExtractMinutesSignStatus,
  extractPatientDemographics,
  extractPatientDepartment,
  resolveConsultationStaff,
  selectExtractMinutesForm,
  sortConsultationsLatestFirst,
} from "../src/shared/consultation-domain.js";
import {
  getConsultationContext,
  getConsultationExtractStatus,
  resolveConsultationPatientId,
  signConsultationExtract,
} from "../src/background/consultation-service.js";
import {
  createMessageHandler,
  writeBearerToken,
} from "../src/background/his-api-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");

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
    _map: map,
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(map.entries());
      }
      const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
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

function makeJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeEmptyResponse(status = 200) {
  return new Response("", { status });
}

function buildPhieuInPayload({ consultationId = "134593", signed = false, includeP205 = true } = {}) {
  const forms = [
    {
      id: 501,
      ma: "P207",
      baoCaoId: 862,
      maBaoCao: "EMR_BA320",
      dsSoPhieu: [
        {
          baoCaoId: 862,
          maBaoCao: "EMR_BA320",
          maPhieu: "P207",
          soPhieu: String(consultationId),
          trangThai: 0,
        },
      ],
    },
    {
      id: 903,
      ma: "P454",
      baoCaoId: 1003,
      maBaoCao: "EMR_BA305",
      dsSoPhieu: [
        {
          baoCaoId: 1003,
          maBaoCao: "EMR_BA305",
          maPhieu: "P454",
          soPhieu: String(consultationId),
          trangThai: 0,
        },
      ],
    },
  ];

  if (includeP205) {
    forms.push({
      id: 503,
      ma: EXTRACT_FORM_CODE,
      baoCaoId: EXTRACT_REPORT_ID,
      maBaoCao: EXTRACT_REPORT_CODE,
      dsSoPhieu: [
        signed
          ? {
              baoCaoId: EXTRACT_REPORT_ID,
              chuKySo: 1,
              maBaoCao: EXTRACT_REPORT_CODE,
              maPhieu: EXTRACT_FORM_CODE,
              quyenKyTiepTheoId: 3,
              soCapKy: 2,
              soPhieu: String(consultationId),
              lichSuKyId: 3389276,
              trangThai: 10,
              dsChuKy: [
                {
                  id: 3389276,
                  chuKySo: 1,
                  nguoiKyId: 4586,
                  tenNguoiKy: "Bùi Hải Nam",
                  quyenKyId: 3,
                  trangThai: 10,
                },
              ],
            }
          : {
              baoCaoId: EXTRACT_REPORT_ID,
              chuKySo: 1,
              maBaoCao: EXTRACT_REPORT_CODE,
              maPhieu: EXTRACT_FORM_CODE,
              quyenKyTiepTheoId: 3,
              soCapKy: 2,
              soPhieu: String(consultationId),
              trangThai: 0,
            },
      ],
    });
  }

  return { code: 0, data: forms };
}

async function invokeHandler(handler, message, sender) {
  return new Promise((resolve) => {
    let keepOpen = false;
    let settled = false;
    let capturedResponse;

    keepOpen = handler(message, sender, (response) => {
      capturedResponse = response;
      settled = true;
      queueMicrotask(() => resolve({ keepOpen, response: capturedResponse }));
    });

    if (keepOpen === false && settled) {
      return;
    }
  });
}

describe("v5 Phase 03: Consultation Domain & Trích Biên bản (P205) Signing Service", () => {
  it("1. Extracts demographics (+07:00 age), department, and builds ordered typo-clean surgical templates", () => {
    // Purity invariant: no window, document, or chrome.* references in consultation-domain.js
    const domainSource = fs.readFileSync(
      path.join(EXTENSION_ROOT, "src/shared/consultation-domain.js"),
      "utf8"
    );
    assert.equal(/\b(window|document|chrome)\b/.test(domainSource), false);

    // Numeric genders
    const maleDemo = extractPatientDemographics({ gioiTinh: 1, tuoi: 74 });
    assert.deepEqual(maleDemo, {
      genderText: "Nam",
      ageYears: 74,
      phrase: "Nam 74 tuổi",
    });

    const femaleDemo = extractPatientDemographics({ gioiTinh: 2, tuoi: 42 });
    assert.deepEqual(femaleDemo, {
      genderText: "Nữ",
      ageYears: 42,
      phrase: "Nữ 42 tuổi",
    });

    // String genders (checking female doesn't collide with male)
    assert.equal(extractPatientDemographics({ gioiTinh: "female" }).genderText, "Nữ");
    assert.equal(extractPatientDemographics({ gioiTinh: "male" }).genderText, "Nam");

    // Asia/Bangkok (+07:00) birth-date fallback before & after birthday
    const beforeBirthdayMs = Date.parse("2026-06-07T23:30:00+07:00");
    const onBirthdayMs = Date.parse("2026-06-08T00:05:00+07:00");
    assert.equal(
      extractPatientDemographics(
        { gioiTinh: 1, ngaySinh: "1952-06-08T00:00:00+07:00" },
        { nowMs: beforeBirthdayMs }
      ).ageYears,
      73
    );
    assert.equal(
      extractPatientDemographics(
        { gioiTinh: 1, ngaySinh: "1952-06-08T00:00:00+07:00" },
        { nowMs: onBirthdayMs }
      ).ageYears,
      74
    );

    // Missing demographics graceful fallback
    assert.deepEqual(extractPatientDemographics({}), {
      genderText: null,
      ageYears: null,
      phrase: "...... tuổi",
    });

    // Department extraction from noi-tru and nb-dot-dieu-tri fallback
    const deptFromNoiTru = extractPatientDepartment({
      khoaNbId: 180,
      maKhoaNb: "B015",
      tenKhoaNb: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
      khoaNbVietTat: "PTCS",
    });
    assert.deepEqual(deptFromNoiTru, {
      id: 180,
      code: "B015",
      name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
      shortName: "PTCS",
    });

    const deptFallback = extractPatientDepartment({
      khoa: { id: 180, ma: "B015", ten: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG", vietTat: "PTCS" },
    });
    assert.deepEqual(deptFallback, deptFromNoiTru);
    assert.equal(extractPatientDepartment({}), null);

    // Build complete two-phase payload for female age 42
    const payload = buildConsultationAutofillPayload({
      patientRecord: {
        gioiTinh: 2,
        tuoi: 42,
        khoaNbId: 180,
        maKhoaNb: "B015",
        tenKhoaNb: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
        khoaNbVietTat: "PTCS",
      },
      jwtSigner: {
        nhanVienId: 4586,
        userName: "VD01263",
        fullName: "Bùi Hải Nam",
      },
    });

    assert.deepEqual(
      payload.triggers.map((t) => [t.key, t.value, t.codeValue, Boolean(t.triggersFormSwap)]),
      [
        ["capHoiChan", "Hội chẩn khoa", 10, false],
        ["tienLuong", "Nặng", 10, false],
        ["loaiHoiChan", "Hội chẩn thông qua mổ", 30, true],
      ]
    );
    assert.equal(CONSULTATION_SELECT_DEFAULTS.loaiPt.text, "Theo yêu cầu");
    assert.equal(payload.fields.loaiPt.value, "Theo yêu cầu");
    assert.deepEqual(payload.fields.moiKhoaHoiChan.searchQueries, [
      "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
      "PTCS",
      "B015",
    ]);

    const preOpText = payload.fields.truocPt.value;
    assert.ok(preOpText.startsWith("Bệnh nhân Nữ 42 tuổi, vào viện với lí do."));
    assert.ok(preOpText.includes("Tim đều, T1, T2 rõ"));
    assert.equal(preOpText.includes("Tiêm đều"), false);

    assert.equal(
      payload.fields.xetNghiem.value,
      "Các xét nghiệm trong giới hạn bình thường"
    );
    assert.equal(CONSULTATION_TEXT_TEMPLATES.xetNghiem, "Các xét nghiệm trong giới hạn bình thường");
    assert.equal(payload.fields.ketQuaXqClvtNguc.value, ".................");
    assert.equal(payload.fields.chanDoanTruocPt.value, ".................");
    assert.equal(payload.fields.phuongPhapPt.value, "Phẫu thuật .................");
    assert.equal(payload.fields.yKienThongQuaMo.value, ".................");

    // Verify optional "Hội chẩn thường"-only specs are marked optional + if_empty_only
    const optionalKeys = CONSULTATION_FIELD_SPECS.filter((s) => s.optional).map((s) => s.key);
    assert.deepEqual(optionalKeys, [
      "ketQuaLamSang",
      "tienSuBanThan",
      "tienSuGiaDinh",
      "toanThan",
      "cacBoPhan",
    ]);
    assert.equal(EXTRACT_MINUTES_SPEC.maPhieu, "P205");
    assert.equal(EXTRACT_MINUTES_SPEC.baoCaoId, 41);
  });

  it("2. Resolves Chủ trì, Phẫu thuật viên chính, and dynamic/overridden Thư ký staff roles", () => {
    // Default Chair/Surgeon + JWT fallback for Thư ký when catalog omits row
    const defaultResolved = resolveConsultationStaff({
      settings: {
        consultationChairCode: DEFAULT_CONSULTATION_STAFF.chairCode,
        consultationChairName: DEFAULT_CONSULTATION_STAFF.chairName,
        consultationSurgeonCode: DEFAULT_CONSULTATION_STAFF.surgeonCode,
        consultationSurgeonName: DEFAULT_CONSULTATION_STAFF.surgeonName,
        consultationSecretaryCode: "",
        consultationSecretaryName: "",
      },
      jwtSigner: {
        nhanVienId: 4586,
        userName: "VD01263",
        fullName: "Bùi Hải Nam",
      },
    });

    assert.equal(defaultResolved.chuTri.display, "VD01244 - Đỗ Mạnh Hùng");
    assert.equal(defaultResolved.ptvChinh.display, "VD01244 - Đỗ Mạnh Hùng");
    assert.equal(defaultResolved.thuKy.nhanVienId, 4586);
    assert.equal(defaultResolved.thuKy.code, "VD01263");
    assert.equal(defaultResolved.thuKy.name, "Bùi Hải Nam");
    assert.equal(defaultResolved.thuKy.display, "VD01263 - Bùi Hải Nam");
    assert.equal(defaultResolved.thuKy.source, "jwt");

    // Catalog resolution by nhanVienId when JWT userName isn't employee ma
    const catalogResolved = resolveConsultationStaff({
      settings: { consultationSecretaryCode: "" },
      jwtSigner: {
        nhanVienId: 4586,
        userName: "nam.bh",
        fullName: "Bùi Hải Nam",
      },
      staffCatalog: {
        data: [
          { id: 4585, ma: "VD01244", ten: "Đỗ Mạnh Hùng" },
          { id: 4586, ma: "VD01263", ten: "Bùi Hải Nam" },
        ],
      },
    });
    assert.equal(catalogResolved.thuKy.source, "catalog");
    assert.equal(catalogResolved.thuKy.display, "VD01263 - Bùi Hải Nam");
    assert.equal(catalogResolved.chuTri.nhanVienId, 4585);

    // Explicit Settings override for all 3 roles
    const overridden = resolveConsultationStaff({
      settings: {
        consultationChairCode: "VD01207",
        consultationChairName: "Vũ Văn Cường",
        consultationSurgeonCode: "VD01244",
        consultationSurgeonName: "Đỗ Mạnh Hùng",
        consultationSecretaryCode: "VD02374",
        consultationSecretaryName: "Đinh Thế Hưng",
      },
      jwtSigner: {
        nhanVienId: 4586,
        userName: "VD01263",
        fullName: "Bùi Hải Nam",
      },
    });
    assert.equal(overridden.chuTri.display, "VD01207 - Vũ Văn Cường");
    assert.equal(overridden.ptvChinh.display, "VD01244 - Đỗ Mạnh Hùng");
    assert.equal(overridden.thuKy.source, "settings");
    assert.equal(overridden.thuKy.display, "VD02374 - Đinh Thế Hưng");
  });

  it("3. Sorts consultations newest-first and scans P205 status across 0/newest-unsigned/older-unsigned/all-signed matrix", async () => {
    // Domain sort verification (including equal-timestamp id tie-break)
    const sorted = sortConsultationsLatestFirst({
      data: [
        { id: 132074, thoiGianThucHien: "2026-12-01T10:00:00+07:00" },
        { id: 134590, thoiGianThucHien: "2026-12-02T18:42:17+07:00" },
        { id: 134593, thoiGianThucHien: "2026-12-02T18:42:17+07:00" },
      ],
    });
    assert.deepEqual(
      sorted.map((r) => r.id),
      [134593, 134590, 132074]
    );

    const nowMs = Date.parse("2026-12-02T19:00:00+07:00");
    const token = createFakeJwt({
      nhanVienId: 4586,
      user_name: "VD01263",
      full_name: "Bùi Hải Nam",
      exp: Math.floor((nowMs + 3600_000) / 1000),
    });

    // Case A: 0 consultations
    {
      const storage = createTrackedStorage();
      await writeBearerToken(storage, token, HIS_API_ORIGIN);
      const fetchImpl = async () => makeJsonResponse({ code: 0, data: [] });
      const res = await getConsultationExtractStatus(
        { nbDotDieuTriId: "587722" },
        { fetchImpl, storage, nowMs }
      );
      assert.equal(res.ok, true);
      assert.equal(res.data.hasConsultations, false);
      assert.equal(res.data.hasUnsignedExtract, false);
      assert.equal(res.data.targetConsultation, null);
    }

    // Case B: 2 consultations, newest (134593) unsigned -> selects 134593 and stops early
    {
      const storage = createTrackedStorage();
      await writeBearerToken(storage, token, HIS_API_ORIGIN);
      const urls = [];
      const fetchImpl = async (url) => {
        urls.push(url);
        if (url.includes("/nb-bien-ban-hoi-chan?")) {
          return makeJsonResponse({
            code: 0,
            data: [
              { id: 132074, thoiGianThucHien: "2026-12-01T10:00:00+07:00" },
              { id: 134593, thoiGianThucHien: "2026-12-02T18:42:17+07:00" },
            ],
          });
        }
        if (url.includes("chiDinhTuDichVuId=134593")) {
          return makeJsonResponse(buildPhieuInPayload({ consultationId: "134593", signed: false }));
        }
        throw new Error(`Unexpected extra fetch: ${url}`);
      };

      const res = await getConsultationExtractStatus(
        { nbDotDieuTriId: "587722" },
        { fetchImpl, storage, nowMs }
      );
      assert.equal(res.ok, true);
      assert.equal(res.data.hasConsultations, true);
      assert.equal(res.data.hasUnsignedExtract, true);
      assert.equal(res.data.targetConsultation.id, "134593");
      assert.equal(res.data.latestConsultation.id, "134593");
      assert.equal(urls.length, 2);
    }

    // Case C: newest (134593) signed, older (132074) unsigned -> selects 132074
    {
      const storage = createTrackedStorage();
      await writeBearerToken(storage, token, HIS_API_ORIGIN);
      const fetchImpl = async (url) => {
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
      };

      const res = await getConsultationExtractStatus(
        { nbDotDieuTriId: "587722" },
        { fetchImpl, storage, nowMs }
      );
      assert.equal(res.ok, true);
      assert.equal(res.data.hasUnsignedExtract, true);
      assert.equal(res.data.targetConsultation.id, "132074");
      assert.equal(res.data.latestConsultation.id, "134593");
      assert.equal(res.data.latestConsultation.signed, true);
    }

    // Case D: both signed -> hasUnsignedExtract: false, allSigned: true
    {
      const storage = createTrackedStorage();
      await writeBearerToken(storage, token, HIS_API_ORIGIN);
      const fetchImpl = async (url) => {
        if (url.includes("/nb-bien-ban-hoi-chan?")) {
          return makeJsonResponse({
            code: 0,
            data: [
              { id: 134593, thoiGianThucHien: "2026-12-02T18:42:17+07:00" },
              { id: 132074, thoiGianThucHien: "2026-12-01T10:00:00+07:00" },
            ],
          });
        }
        return makeJsonResponse(buildPhieuInPayload({ signed: true }));
      };

      const res = await getConsultationExtractStatus(
        { nbDotDieuTriId: "587722" },
        { fetchImpl, storage, nowMs }
      );
      assert.equal(res.ok, true);
      assert.equal(res.data.hasConsultations, true);
      assert.equal(res.data.hasUnsignedExtract, false);
      assert.equal(res.data.allSigned, true);
      assert.equal(res.data.targetConsultation, null);
    }

    // Pure extractors edge verification
    assert.equal(selectExtractMinutesForm(buildPhieuInPayload({ includeP205: false })), null);
    assert.equal(extractExtractMinutesSignStatus(null).exists, false);
    assert.equal(extractBaoCaoDaInIdFromTrichBienBan({ data: [{ id: 29863046 }] }), 29863046);
    assert.equal(extractBaoCaoDaInIdFromTrichBienBan({ data: [] }), null);
    assert.deepEqual(
      buildExtractTrinhKyPayload({ baoCaoDaInId: 29863046, nguoiKyId: 4586 }),
      { baoCaoDaInId: 29863046, trinhKyVaiTroId: null, nguoiKyId: 4586 }
    );
  });

  it("4. Executes full P205 signing on https://his.vduh.org with idempotency, dedup, and 403 error handling", async () => {
    const nowMs = Date.parse("2026-12-02T19:00:00+07:00");
    const token = createFakeJwt({
      nhanVienId: 4586,
      user_name: "VD01263",
      full_name: "Bùi Hải Nam",
      exp: Math.floor((nowMs + 3600_000) / 1000),
    });

    // Full signing + concurrent deduplication on https://his.vduh.org
    {
      const storage = createTrackedStorage();
      await writeBearerToken(storage, token, HIS_VDUH_API_ORIGIN);

      let signed = false;
      let trinhKyCount = 0;
      const calls = [];

      const fetchImpl = async (url, init = {}) => {
        calls.push({ url, method: init.method ?? "GET", headers: init.headers, body: init.body });

        if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-bien-ban-hoi-chan?page=0&size=10&dsTrangThaiHoiChan=0%2C150&nbDotDieuTriId=587722`) {
          return makeJsonResponse({
            code: 0,
            data: [{ id: 134593, thoiGianThucHien: "2026-12-02T18:42:17+07:00" }],
          });
        }
        if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722?${EXTRACT_PHIEU_IN_QUERY}&chiDinhTuDichVuId=134593`) {
          return makeJsonResponse(buildPhieuInPayload({ consultationId: "134593", signed }));
        }
        if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban?id=134593&maBaoCao=trich_bien_ban`) {
          return makeJsonResponse({
            code: 0,
            data: [{ id: 29863046, baoCaoId: 41, maBaoCao: "trich_bien_ban", soPhieu: "134593" }],
          });
        }
        if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky` && init.method === "POST") {
          trinhKyCount += 1;
          signed = true;
          return makeEmptyResponse(200);
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const inFlightMap = new Map();
      const [first, second] = await Promise.all([
        signConsultationExtract(
          { nbDotDieuTriId: "587722" },
          { fetchImpl, storage, nowMs, apiOrigin: HIS_VDUH_API_ORIGIN, webOrigin: HIS_VDUH_ORIGIN, inFlightMap }
        ),
        signConsultationExtract(
          { nbDotDieuTriId: "587722" },
          { fetchImpl, storage, nowMs, apiOrigin: HIS_VDUH_API_ORIGIN, webOrigin: HIS_VDUH_ORIGIN, inFlightMap }
        ),
      ]);

      assert.equal(first.ok, true);
      assert.equal(first.status, "assigned");
      assert.equal(first.verified, true);
      assert.equal(first.data.consultationId, "134593");
      assert.equal(first.data.baoCaoDaInId, 29863046);
      assert.strictEqual(first, second);
      assert.equal(trinhKyCount, 1);

      const postCall = calls.find((c) => c.method === "POST");
      assert.deepEqual(JSON.parse(postCall.body), {
        baoCaoDaInId: 29863046,
        trinhKyVaiTroId: null,
        nguoiKyId: 4586,
      });
      assert.equal(
        postCall.headers.uri,
        `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593`
      );

      // Retry when already signed -> zero writes
      const retryCallsBefore = calls.length;
      const retryRes = await signConsultationExtract(
        { nbDotDieuTriId: "587722" },
        { fetchImpl, storage, nowMs, apiOrigin: HIS_VDUH_API_ORIGIN, webOrigin: HIS_VDUH_ORIGIN, inFlightMap }
      );
      assert.equal(retryRes.ok, true);
      assert.equal(retryRes.status, "already_signed");
      assert.equal(trinhKyCount, 1);
      assert.equal(
        calls.slice(retryCallsBefore).some((c) => c.method === "POST"),
        false
      );
    }

    // 403 QK003 permission error handling (HIS code: 403 business error)
    {
      const storage = createTrackedStorage();
      await writeBearerToken(storage, token, HIS_VDUH_API_ORIGIN);

      const fetchImpl = async (url, init = {}) => {
        if (url.includes("/nb-bien-ban-hoi-chan?")) {
          return makeJsonResponse({
            code: 0,
            data: [{ id: 134593, thoiGianThucHien: "2026-12-02T18:42:17+07:00" }],
          });
        }
        if (url.includes("/phieu-in/")) {
          return makeJsonResponse(buildPhieuInPayload({ consultationId: "134593", signed: false }));
        }
        if (url.includes("/trich-bien-ban?")) {
          return makeJsonResponse({ code: 0, data: [{ id: 29863046 }] });
        }
        if (url.includes("/nv-lich-su-ky/trinh-ky") && init.method === "POST") {
          return makeJsonResponse({ code: 403, message: "" });
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const res = await signConsultationExtract(
        { nbDotDieuTriId: "587722", consultationId: "134593" },
        { fetchImpl, storage, nowMs, apiOrigin: HIS_VDUH_API_ORIGIN, webOrigin: HIS_VDUH_ORIGIN }
      );
      assert.equal(res.ok, false);
      assert.equal(res.code, "SIGNING_PERMISSION_DENIED");
      assert.ok(res.message.includes("QK003"));
    }

    // NO_CONSULTATION_FOUND when patient has no consultations
    {
      const storage = createTrackedStorage();
      await writeBearerToken(storage, token, HIS_VDUH_API_ORIGIN);
      const fetchImpl = async () => makeJsonResponse({ code: 0, data: [] });

      const res = await signConsultationExtract(
        { nbDotDieuTriId: "587722" },
        { fetchImpl, storage, nowMs, apiOrigin: HIS_VDUH_API_ORIGIN, webOrigin: HIS_VDUH_ORIGIN }
      );
      assert.equal(res.ok, false);
      assert.equal(res.code, "NO_CONSULTATION_FOUND");
    }
  });

  it("5. Routes RESOLVE_CONSULTATION_PATIENT, GET_CONSULTATION_CONTEXT, GET_CONSULTATION_STATUS, and SIGN_CONSULTATION_EXTRACT with origin & sender security", async () => {
    const nowMs = Date.parse("2026-12-02T19:00:00+07:00");
    const token = createFakeJwt({
      nhanVienId: 4586,
      user_name: "VD01263",
      full_name: "Bùi Hải Nam",
      exp: Math.floor((nowMs + 3600_000) / 1000),
    });

    const storage = createTrackedStorage();
    await writeBearerToken(storage, token, HIS_VDUH_API_ORIGIN);

    const requestLog = [];
    let isSigned = false;
    const fetchImpl = async (url, init = {}) => {
      requestLog.push({ url, method: init.method ?? "GET" });

      if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-bien-ban-hoi-chan/134593`) {
        return makeJsonResponse({ code: 0, data: { id: 134593, nbDotDieuTriId: 587722 } });
      }
      if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/noi-tru/587722`) {
        // Omit age/department to also verify lazy fallback to nb-dot-dieu-tri/587722
        return makeJsonResponse({ code: 0, data: { id: 587722, gioiTinh: 1 } });
      }
      if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/587722`) {
        return makeJsonResponse({
          code: 0,
          data: {
            id: 587722,
            gioiTinh: 1,
            ngaySinh: "1952-06-08T00:00:00+07:00",
            khoa: {
              id: 180,
              ma: "B015",
              ten: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
              vietTat: "PTCS",
            },
          },
        });
      }
      if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/dm-nhan-vien/tong-hop?active=true`) {
        return makeJsonResponse({
          code: 0,
          data: [
            { id: 4585, ma: "VD01244", ten: "Đỗ Mạnh Hùng" },
            { id: 4586, ma: "VD01263", ten: "Bùi Hải Nam" },
          ],
        });
      }
      if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-bien-ban-hoi-chan?page=0&size=10&dsTrangThaiHoiChan=0%2C150&nbDotDieuTriId=587722`) {
        return makeJsonResponse({
          code: 0,
          data: [{ id: 134593, thoiGianThucHien: "2026-12-02T18:42:17+07:00" }],
        });
      }
      if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/587722?${EXTRACT_PHIEU_IN_QUERY}&chiDinhTuDichVuId=134593`) {
        return makeJsonResponse(buildPhieuInPayload({ consultationId: "134593", signed: isSigned }));
      }
      if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-bien-ban-hoi-chan/trich-bien-ban?id=134593&maBaoCao=trich_bien_ban`) {
        return makeJsonResponse({ code: 0, data: [{ id: 29863046 }] });
      }
      if (url === `${HIS_VDUH_API_ORIGIN}/api/his/v1/nv-lich-su-ky/trinh-ky` && init.method === "POST") {
        isSigned = true;
        return makeEmptyResponse(200);
      }

      throw new Error(`Unexpected URL: ${url}`);
    };

    const settingsStorage = createTrackedStorage();
    const handler = createMessageHandler({
      fetchImpl,
      storage,
      settingsStorage,
      runtimeId: "ext-id-1",
      runtime: { id: "ext-id-1" },
      nowMs,
    });

    const vduhSender = {
      id: "ext-id-1",
      origin: HIS_VDUH_ORIGIN,
      tab: { url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/134593` },
    };

    // Unauthorized sender rejected
    const evilSender = {
      id: "ext-id-1",
      origin: "https://evil.example.com",
      tab: { url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` },
    };
    const rejected = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT, consultationId: "134593" },
      evilSender
    );
    assert.equal(rejected.keepOpen, false);
    assert.equal(rejected.response.ok, false);
    assert.equal(rejected.response.code, "FORBIDDEN");

    // 1. RESOLVE_CONSULTATION_PATIENT
    const resolvedPatient = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT, consultationId: "134593" },
      vduhSender
    );
    assert.equal(resolvedPatient.keepOpen, true);
    assert.equal(resolvedPatient.response.ok, true);
    assert.equal(resolvedPatient.response.data.patientId, "587722");

    // 2. GET_CONSULTATION_CONTEXT (resolving via consultationId + lazy nb-dot-dieu-tri + staff catalog)
    const contextRes = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.GET_CONSULTATION_CONTEXT, consultationId: "134593" },
      vduhSender
    );
    assert.equal(contextRes.response.ok, true);
    assert.equal(contextRes.response.data.patientId, "587722");
    assert.equal(contextRes.response.data.demographics.phrase, "Nam 74 tuổi");
    assert.equal(contextRes.response.data.department.name, "TRUNG TÂM PHẪU THUẬT CỘT SỐNG");
    assert.equal(contextRes.response.data.staff.thuKy.source, "catalog");
    assert.equal(contextRes.response.data.staff.thuKy.display, "VD01263 - Bùi Hải Nam");

    // 3. GET_CONSULTATION_STATUS
    const statusRes = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.GET_CONSULTATION_STATUS, nbDotDieuTriId: "587722" },
      vduhSender
    );
    assert.equal(statusRes.response.ok, true);
    assert.equal(statusRes.response.data.hasUnsignedExtract, true);
    assert.equal(statusRes.response.data.targetConsultation.id, "134593");

    // 4. SIGN_CONSULTATION_EXTRACT
    const signRes = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT, nbDotDieuTriId: "587722", consultationId: "134593" },
      vduhSender
    );
    assert.equal(signRes.response.ok, true);
    assert.equal(signRes.response.status, "assigned");
    assert.equal(signRes.response.verified, true);
    assert.ok(requestLog.every((entry) => entry.url.startsWith(HIS_VDUH_API_ORIGIN)));

    // 5. Invalid consultation ID check via handler
    const invalidRes = await invokeHandler(
      handler,
      { type: MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT, consultationId: "abc" },
      vduhSender
    );
    assert.equal(invalidRes.response.ok, false);
    assert.equal(invalidRes.response.code, "INVALID_CONSULTATION_ID");

    // 6. Direct service sanity on LAN origin when token is missing
    const emptyLanStorage = createTrackedStorage();
    const lanNoToken = await resolveConsultationPatientId("134593", {
      fetchImpl,
      storage: emptyLanStorage,
      apiOrigin: HIS_API_ORIGIN,
      webOrigin: HIS_WEB_ORIGIN,
      nowMs,
    });
    assert.equal(lanNoToken.ok, false);
    assert.equal(lanNoToken.code, "NO_TOKEN");
  });
});
