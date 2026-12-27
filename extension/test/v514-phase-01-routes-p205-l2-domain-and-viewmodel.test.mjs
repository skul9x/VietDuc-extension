import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CLINIC_CONSULTATION_ROUTE_REGEX,
  CLINIC_DEFAULT_CONSULTATION_DEPARTMENT,
  EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE,
  EXTRACT_LEVEL2_PERMISSION_ID,
  EXTRACT_LEVEL2_SIGN_LEVEL,
  HIS_API_ORIGIN,
  HIS_SHARED_WORKFLOW_SCOPE,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  P205_L2_BATCH_STAGGER_MS,
  P205_L2_ITEM_STATUSES,
  P205_L2_QUEUE_MAX_ENTRIES,
  P205_L2_QUEUE_TTL_MS,
  REFERRAL_SIGN_PERMISSION_ID,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  extractPatientIdFromUrl,
  parseHisRoute,
} from "../src/shared/url-parser.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";
import * as consultationDomain from "../src/shared/consultation-domain.js";

const {
  computeConsultationExtractDisplay,
  computeP205L2QueueDisplay,
  getP205L2BatchStateStorageKey,
  getP205L2QueueStorageKey,
  removeP205L2QueueItem,
  sanitizeP205L2BatchState,
  sanitizeP205L2Queue,
  sanitizeP205L2QueueItem,
  upsertP205L2Queue,
} = uiHelpers;

const {
  buildConsultationAutofillPayload,
  buildExtractLevel2TrinhKyPayload,
  extractConsultationChair,
  extractExtractMinutesSignStatus,
  extractPatientDepartment,
  resolveConsultationDepartment,
  resolveP205Level2Signer,
  selectExtractMinutesForm,
} = consultationDomain;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const SHARED_DIR = path.join(EXTENSION_ROOT, "src/shared");

function extractStaticImports(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const imports = [];
  const staticImportRe =
    /(?:^|\n)\s*(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let match;
  while ((match = staticImportRe.exec(source)) !== null) {
    imports.push(path.resolve(path.dirname(filePath), match[1]));
  }
  return { source, imports };
}

describe("v5.14 Phase 01: Shared Clinic Routes, P205 Level-2 Domain & Queue View-Models", () => {
  it("1. verifies constants integrity and clinic/inpatient/consultation route parsing", () => {
    assert.ok(CLINIC_CONSULTATION_ROUTE_REGEX instanceof RegExp);
    assert.equal(Object.isFrozen(CLINIC_DEFAULT_CONSULTATION_DEPARTMENT), true);
    assert.deepEqual(CLINIC_DEFAULT_CONSULTATION_DEPARTMENT, {
      id: 180,
      code: "B015",
      name: "TRUNG TÂM PHẪU THUẬT CỘT SỐNG",
      shortName: "PTCS",
    });

    assert.equal(EXTRACT_LEVEL2_SIGN_LEVEL, 2);
    assert.equal(EXTRACT_LEVEL2_PERMISSION_ID, REFERRAL_SIGN_PERMISSION_ID);
    assert.equal(EXTRACT_LEVEL2_PERMISSION_ID, 2202);
    assert.equal(EXTRACT_LEVEL1_DIGITAL_SIGNED_STATE, 50);
    assert.equal(P205_L2_QUEUE_MAX_ENTRIES, 100);
    assert.equal(P205_L2_QUEUE_TTL_MS, 14 * 24 * 60 * 60 * 1000);
    assert.equal(P205_L2_BATCH_STAGGER_MS, 200);

    assert.equal(Object.isFrozen(P205_L2_ITEM_STATUSES), true);
    assert.deepEqual(P205_L2_ITEM_STATUSES, {
      PENDING: "pending",
      RUNNING: "running",
      WAITING_L1_DIGITAL: "waiting_l1_digital",
      ERROR: "error",
    });

    assert.equal(Object.isFrozen(STORAGE_KEYS), true);
    assert.equal(STORAGE_KEYS.P205_L2_QUEUE_ORIGIN_PREFIX, "hisP205L2Queue::");
    assert.equal(STORAGE_KEYS.P205_L2_BATCH_ORIGIN_PREFIX, "hisP205L2Batch::");

    assert.equal(Object.isFrozen(MESSAGE_TYPES), true);
    assert.equal(MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE, "GET_P205_L2_QUEUE_STATE");
    assert.equal(MESSAGE_TYPES.ADD_P205_L2_QUEUE_ITEM, "ADD_P205_L2_QUEUE_ITEM");
    assert.equal(MESSAGE_TYPES.REMOVE_P205_L2_QUEUE_ITEM, "REMOVE_P205_L2_QUEUE_ITEM");
    assert.equal(MESSAGE_TYPES.CLEAR_P205_L2_QUEUE, "CLEAR_P205_L2_QUEUE");
    assert.equal(MESSAGE_TYPES.RUN_P205_L2_BATCH_SIGN, "RUN_P205_L2_BATCH_SIGN");

    // Outpatient clinic routes on LAN and VDUH across ?tab=0, ?tab=4, no query, and 3-segment form
    const clinicCases = [
      {
        url: `${HIS_WEB_ORIGIN}/kham-benh/2084/21141105/610115/2612120326?tab=4`,
        webOrigin: HIS_WEB_ORIGIN,
        apiOrigin: HIS_API_ORIGIN,
        patientId: "610115",
      },
      {
        url: `${HIS_WEB_ORIGIN}/kham-benh/2084/21076858/609248/2612120030?tab=0`,
        webOrigin: HIS_WEB_ORIGIN,
        apiOrigin: HIS_API_ORIGIN,
        patientId: "609248",
      },
      {
        url: `${HIS_WEB_ORIGIN}/kham-benh/2084/21076858/609248/`,
        webOrigin: HIS_WEB_ORIGIN,
        apiOrigin: HIS_API_ORIGIN,
        patientId: "609248",
      },
      {
        url: `${HIS_VDUH_ORIGIN}/kham-benh/2084/21141105/610115/2612120326?tab=4`,
        webOrigin: HIS_VDUH_ORIGIN,
        apiOrigin: HIS_VDUH_API_ORIGIN,
        patientId: "610115",
      },
      {
        url: `${HIS_VDUH_ORIGIN}/kham-benh/2084/21141105/610115`,
        webOrigin: HIS_VDUH_ORIGIN,
        apiOrigin: HIS_VDUH_API_ORIGIN,
        patientId: "610115",
      },
    ];

    for (const testCase of clinicCases) {
      assert.deepEqual(parseHisRoute(testCase.url), {
        webOrigin: testCase.webOrigin,
        apiOrigin: testCase.apiOrigin,
        routeType: "clinic_consultation",
        patientId: testCase.patientId,
        consultationId: null,
      });
      assert.equal(extractPatientIdFromUrl(testCase.url), testCase.patientId);
    }

    // Invalid/zero IDs must not classify as clinic_consultation
    for (const badClinicUrl of [
      `${HIS_WEB_ORIGIN}/kham-benh/0/21141105/610115/2612120326`,
      `${HIS_WEB_ORIGIN}/kham-benh/2084/0/610115`,
      `${HIS_WEB_ORIGIN}/kham-benh/2084/21141105/0`,
      `${HIS_WEB_ORIGIN}/kham-benh/2084/21141105`,
      `${HIS_WEB_ORIGIN}/kham-benh/abc/21141105/610115`,
      `${HIS_WEB_ORIGIN}/kham-benh/2084/21141105/610115/2612120326/extra`,
    ]) {
      const parsed = parseHisRoute(badClinicUrl);
      assert.equal(parsed.routeType, "other");
      assert.equal(parsed.patientId, null);
      assert.equal(extractPatientIdFromUrl(badClinicUrl), null);
    }

    // Disallowed origin or API origin must be rejected
    assert.deepEqual(
      parseHisRoute("https://evil.example/kham-benh/2084/21141105/610115/2612120326"),
      {
        webOrigin: null,
        apiOrigin: null,
        routeType: null,
        patientId: null,
        consultationId: null,
      }
    );
    assert.equal(
      parseHisRoute(`${HIS_VDUH_API_ORIGIN}/kham-benh/2084/21141105/610115`).routeType,
      null
    );

    // Regression checks for existing inpatient & consultation routes
    assert.deepEqual(
      parseHisRoute(`${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/604362/2612110001`),
      {
        webOrigin: HIS_WEB_ORIGIN,
        apiOrigin: HIS_API_ORIGIN,
        routeType: "patient_detail",
        patientId: "604362",
        consultationId: null,
      }
    );
    assert.deepEqual(
      parseHisRoute(
        `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/chi-tiet/604362/2612110001/138902`
      ),
      {
        webOrigin: HIS_VDUH_ORIGIN,
        apiOrigin: HIS_VDUH_API_ORIGIN,
        routeType: "consultation_detail",
        patientId: "604362",
        consultationId: "138902",
      }
    );
    assert.deepEqual(
      parseHisRoute(
        `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/bien-ban-hoi-chan/them-moi/604362`
      ),
      {
        webOrigin: HIS_WEB_ORIGIN,
        apiOrigin: HIS_API_ORIGIN,
        routeType: "consultation_create",
        patientId: "604362",
        consultationId: null,
      }
    );
  });

  it("2. verifies extractExtractMinutesSignStatus across unsigned, L1 assigned, L1 digital + L2 placeholder, and L2 assigned", () => {
    const missing = extractExtractMinutesSignStatus(null);
    assert.deepEqual(missing, {
      exists: false,
      signed: false,
      trangThai: null,
      lichSuKyId: null,
      signerName: null,
      signerId: null,
      quyenKyTiepTheoId: null,
      dsChuKy: [],
      soCapKy: null,
      level1TrangThai: null,
      level1DigitallySigned: false,
      level2TrangThai: null,
      level2Signed: false,
      level2SignerId: null,
      level2SignerName: null,
      level2PermissionId: null,
    });

    // 2a. Unsigned P205
    const unsignedMeta = selectExtractMinutesForm({
      data: [
        {
          ma: "P205",
          baoCaoId: 41,
          maBaoCao: "trich_bien_ban",
          dsSoPhieu: [
            {
              soPhieu: "138902",
              soCapKy: 2,
              trangThai: 0,
              lichSuKyId: null,
              quyenKyTiepTheoId: 3,
              dsChuKy: [],
            },
          ],
        },
      ],
    });
    const unsigned = extractExtractMinutesSignStatus(unsignedMeta);
    assert.equal(unsigned.exists, true);
    assert.equal(unsigned.signed, false);
    assert.equal(unsigned.soCapKy, 2);
    assert.equal(unsigned.level1DigitallySigned, false);
    assert.equal(unsigned.level2Signed, false);
    assert.equal(unsigned.level2PermissionId, 3);

    // 2b. L1 assigned-only (trangThai: 10, no fileSauKy) -> signed: true, level1DigitallySigned: false
    const l1Assigned = extractExtractMinutesSignStatus({
      soCapKy: 2,
      trangThai: 10,
      lichSuKyId: 3624976,
      quyenKyTiepTheoId: 3,
      dsChuKy: [
        {
          id: 3624976,
          chuKySo: 1,
          trangThai: 10,
          quyenKyId: 3,
          nguoiKyId: 4576,
          tenNguoiKy: "Bác sĩ Thư Ký",
          fileSauKy: null,
        },
      ],
    });
    assert.equal(l1Assigned.signed, true);
    assert.equal(l1Assigned.level1TrangThai, 10);
    assert.equal(l1Assigned.level1DigitallySigned, false);
    assert.equal(l1Assigned.level2Signed, false);
    assert.equal(l1Assigned.signerName, "Bác sĩ Thư Ký");

    // 2c. L1 digitally signed (trangThai: 50 + fileSauKy) + L2 HIS placeholder (trangThai: 10, nguoiKyId: null, tenNguoiKy: null)
    const l1DigitalL2Placeholder = extractExtractMinutesSignStatus({
      soCapKy: 2,
      trangThai: 50,
      lichSuKyId: 3624976,
      quyenKyTiepTheoId: 2202,
      dsChuKy: [
        {
          id: 3624976,
          chuKySo: 1,
          trangThai: 50,
          quyenKyId: 3,
          nguoiKyId: 4576,
          tenNguoiKy: "Bác sĩ Thư Ký",
          fileSauKy: "bao-cao/2026-12-11/sample.pdf",
        },
        {
          id: 3624976,
          chuKySo: 2,
          trangThai: 10,
          quyenKyId: 2202,
          nguoiKyId: null,
          tenNguoiKy: null,
          fileSauKy: null,
        },
      ],
    });
    assert.equal(l1DigitalL2Placeholder.signed, true);
    assert.equal(l1DigitalL2Placeholder.soCapKy, 2);
    assert.equal(l1DigitalL2Placeholder.level1TrangThai, 50);
    assert.equal(l1DigitalL2Placeholder.level1DigitallySigned, true);
    assert.equal(l1DigitalL2Placeholder.level2TrangThai, 10);
    assert.equal(l1DigitalL2Placeholder.level2Signed, false);
    assert.equal(l1DigitalL2Placeholder.level2SignerId, null);
    assert.equal(l1DigitalL2Placeholder.level2SignerName, null);
    assert.equal(l1DigitalL2Placeholder.level2PermissionId, 2202);

    // 2d. L1 fileSauKy-only (even if trangThai != 50) marks level1DigitallySigned: true
    const l1FileOnly = extractExtractMinutesSignStatus({
      soCapKy: 2,
      trangThai: 10,
      lichSuKyId: 3624976,
      dsChuKy: [
        {
          id: 3624976,
          chuKySo: 1,
          trangThai: 10,
          nguoiKyId: 4576,
          tenNguoiKy: "Bác sĩ Thư Ký",
          fileSauKy: "bao-cao/signed.pdf",
        },
      ],
    });
    assert.equal(l1FileOnly.level1DigitallySigned, true);

    // 2e. L2 assigned (nguoiKyId: 4564, tenNguoiKy: "Đinh Ngọc Sơn", trangThai: 10)
    const l2Assigned = extractExtractMinutesSignStatus({
      soCapKy: 2,
      trangThai: 10,
      lichSuKyId: 3624976,
      quyenKyTiepTheoId: 2202,
      dsChuKy: [
        {
          id: 3624976,
          chuKySo: 1,
          trangThai: 50,
          quyenKyId: 3,
          nguoiKyId: 4576,
          tenNguoiKy: "Bác sĩ Thư Ký",
          fileSauKy: "bao-cao/signed.pdf",
        },
        {
          id: { id: 3624976, chuKySo: 2 },
          chuKySo: 2,
          trangThai: 10,
          quyenKyId: 2202,
          nguoiKyId: 4564,
          tenNguoiKy: "Đinh Ngọc Sơn",
          fileSauKy: null,
        },
      ],
    });
    assert.equal(l2Assigned.level1DigitallySigned, true);
    assert.equal(l2Assigned.level2Signed, true);
    assert.equal(l2Assigned.level2SignerId, 4564);
    assert.equal(l2Assigned.level2SignerName, "Đinh Ngọc Sơn");
    assert.equal(l2Assigned.level2PermissionId, 2202);
  });

  it("3. verifies extractConsultationChair, resolveP205Level2Signer, and buildExtractLevel2TrinhKyPayload", () => {
    // extractConsultationChair shapes
    assert.equal(extractConsultationChair(null), null);
    assert.equal(extractConsultationChair({ id: 138902 }), null);
    assert.deepEqual(
      extractConsultationChair({
        id: 138902,
        chuTriId: 4564,
        chuTri: { id: 4564, ma: "BM055", taiKhoan: "BM055", ten: "Đinh Ngọc Sơn" },
      }),
      { id: 4564, code: "BM055", name: "Đinh Ngọc Sơn" }
    );
    assert.deepEqual(
      extractConsultationChair({
        data: {
          chuTri: { id: "4585", taiKhoan: "VD01244", ten: "Đỗ Mạnh Hùng" },
        },
      }),
      { id: 4585, code: "VD01244", name: "Đỗ Mạnh Hùng" }
    );

    const catalogRows = [
      { id: 4564, ma: "BM055", taiKhoan: "BM055", ten: "Đinh Ngọc Sơn" },
      { id: 4585, ma: "VD01244", taiKhoan: "VD01244", ten: "Đỗ Mạnh Hùng" },
    ];

    // 3a. Primary match by chuTriId (both raw array and { data } catalog shapes)
    const primaryById = resolveP205Level2Signer({
      recordChair: { id: 4564, code: "BM055", name: "Đinh Ngọc Sơn" },
      settings: { consultationChairCode: "VD01244", consultationChairName: "Đỗ Mạnh Hùng" },
      permissionCatalog: { data: catalogRows },
    });
    assert.deepEqual(primaryById, {
      ok: true,
      source: "record_chair",
      fallbackReason: null,
      nhanVienId: 4564,
      ma: "BM055",
      ten: "Đinh Ngọc Sơn",
      display: "BM055 - Đinh Ngọc Sơn",
    });

    // 3b. Primary match by code case-insensitively when id is missing
    const primaryByCode = resolveP205Level2Signer({
      recordChair: { id: null, code: "bm055" },
      settings: { consultationChairCode: "VD01244" },
      permissionCatalog: catalogRows,
    });
    assert.equal(primaryByCode.ok, true);
    assert.equal(primaryByCode.source, "record_chair");
    assert.equal(primaryByCode.nhanVienId, 4564);

    // 3c. Fallback to settings when recordChair is missing
    const fallbackMissing = resolveP205Level2Signer({
      recordChair: null,
      settings: { consultationChairCode: "vd01244", consultationChairName: "Đỗ Mạnh Hùng" },
      permissionCatalog: { data: catalogRows },
    });
    assert.deepEqual(fallbackMissing, {
      ok: true,
      source: "settings_fallback",
      fallbackReason: "record_chair_missing",
      nhanVienId: 4585,
      ma: "VD01244",
      ten: "Đỗ Mạnh Hùng",
      display: "VD01244 - Đỗ Mạnh Hùng",
    });

    // 3d. Fallback to settings when recordChair lacks 2202 permission
    const fallbackUnauthorized = resolveP205Level2Signer({
      recordChair: { id: 9999, code: "NO2202", name: "Chưa cấp quyền" },
      settings: { consultationChairCode: "VD01244", consultationChairName: "Đỗ Mạnh Hùng" },
      permissionCatalog: { data: catalogRows },
    });
    assert.equal(fallbackUnauthorized.ok, true);
    assert.equal(fallbackUnauthorized.source, "settings_fallback");
    assert.equal(fallbackUnauthorized.fallbackReason, "record_chair_no_permission");
    assert.equal(fallbackUnauthorized.nhanVienId, 4585);

    // 3e. Error when neither recordChair nor settings is authorized in 2202 catalog
    const noPerm = resolveP205Level2Signer({
      recordChair: { id: 9999, code: "NO2202" },
      settings: { consultationChairCode: "VD99999" },
      permissionCatalog: { data: catalogRows },
    });
    assert.equal(noPerm.ok, false);
    assert.equal(noPerm.code, "NO_SIGN_PERMISSION");

    const notFound = resolveP205Level2Signer({
      recordChair: null,
      settings: { consultationChairCode: "" },
      permissionCatalog: { data: catalogRows },
    });
    assert.equal(notFound.ok, false);
    assert.equal(notFound.code, "SIGNER_NOT_FOUND");

    // buildExtractLevel2TrinhKyPayload exact payload + invalid inputs
    assert.deepEqual(buildExtractLevel2TrinhKyPayload({ lichSuKyId: 3624976, nguoiKyId: 4564 }), {
      id: 3624976,
      chuKySo: 2,
      nguoiKyId: 4564,
    });
    assert.deepEqual(buildExtractLevel2TrinhKyPayload({ lichSuKyId: "3624976", nguoiKyId: "4564" }), {
      id: 3624976,
      chuKySo: 2,
      nguoiKyId: 4564,
    });
    assert.throws(() => buildExtractLevel2TrinhKyPayload({ lichSuKyId: 0, nguoiKyId: 4564 }), /lichSuKyId/);
    assert.throws(() => buildExtractLevel2TrinhKyPayload({ lichSuKyId: 3624976, nguoiKyId: -1 }), /nguoiKyId/);
    assert.throws(() => buildExtractLevel2TrinhKyPayload({ lichSuKyId: "abc", nguoiKyId: 4564 }), /lichSuKyId/);
  });

  it("4. verifies resolveConsultationDepartment for clinic routes, outpatient wrappers, and inpatient records", () => {
    const inpatientSource = {
      noiTru: {
        id: 604362,
        noiTru: true,
        khoaNbId: 181,
        maKhoaNb: "B016",
        tenKhoaNb: "KHOA PHẪU THUẬT CỘT SỐNG",
        khoaNbVietTat: "PTCS1",
      },
      dotDieuTri: { id: 604362, noiTru: true },
    };

    assert.deepEqual(
      resolveConsultationDepartment({ patientSource: inpatientSource, routeType: "clinic_consultation" }),
      CLINIC_DEFAULT_CONSULTATION_DEPARTMENT
    );
    assert.deepEqual(
      resolveConsultationDepartment({
        patientSource: { id: 609248, noiTru: false, khoa: { id: 187, ma: "B081", ten: "Khoa Khám bệnh" } },
        routeType: "other",
      }),
      CLINIC_DEFAULT_CONSULTATION_DEPARTMENT
    );
    assert.deepEqual(
      resolveConsultationDepartment({
        patientSource: { noiTru: null, dotDieuTri: { id: 609248, noiTru: false, khoa: { id: 187 } } },
        routeType: null,
      }),
      CLINIC_DEFAULT_CONSULTATION_DEPARTMENT
    );
    assert.deepEqual(
      resolveConsultationDepartment({
        patientSource: { noiTru: { noiTru: false }, dotDieuTri: null },
        routeType: null,
      }),
      CLINIC_DEFAULT_CONSULTATION_DEPARTMENT
    );

    // Inpatient preservation
    assert.deepEqual(
      resolveConsultationDepartment({ patientSource: inpatientSource, routeType: "patient_detail" }),
      extractPatientDepartment(inpatientSource)
    );
    assert.deepEqual(
      resolveConsultationDepartment({ patientSource: inpatientSource, routeType: "patient_detail" }),
      {
        id: 181,
        code: "B016",
        name: "KHOA PHẪU THUẬT CỘT SỐNG",
        shortName: "PTCS1",
      }
    );

    // buildConsultationAutofillPayload respects routeType clinic override
    const clinicPayload = buildConsultationAutofillPayload({
      patientRecord: { id: 609248, gioiTinh: 2, tuoi: 55 },
      routeType: "clinic_consultation",
    });
    assert.deepEqual(clinicPayload.department, CLINIC_DEFAULT_CONSULTATION_DEPARTMENT);
    assert.equal(clinicPayload.fields.moiKhoaHoiChan.value, "TRUNG TÂM PHẪU THUẬT CỘT SỐNG");
  });

  it("5. verifies P205 L2 queue storage keys, sanitization, TTL/LRU/prototype safety, and view-models", () => {
    const nowMs = Date.parse("2026-12-12T20:00:00+07:00");

    // Shared Viet Duc workflow scope storage keys (D4) + custom origin isolation
    assert.equal(
      getP205L2QueueStorageKey(`${HIS_API_ORIGIN}/`),
      `hisP205L2Queue::${HIS_SHARED_WORKFLOW_SCOPE}`
    );
    assert.equal(
      getP205L2QueueStorageKey(HIS_VDUH_API_ORIGIN),
      `hisP205L2Queue::${HIS_SHARED_WORKFLOW_SCOPE}`
    );
    assert.equal(getP205L2QueueStorageKey(null), `hisP205L2Queue::${HIS_SHARED_WORKFLOW_SCOPE}`);
    assert.equal(
      getP205L2BatchStateStorageKey(`${HIS_VDUH_API_ORIGIN}///`),
      `hisP205L2Batch::${HIS_SHARED_WORKFLOW_SCOPE}`
    );
    assert.equal(
      getP205L2QueueStorageKey("https://custom-his.example/"),
      "hisP205L2Queue::https://custom-his.example"
    );

    // Invalid item rejection + prototype pollution immunity
    assert.equal(sanitizeP205L2QueueItem(null, nowMs), null);
    assert.equal(sanitizeP205L2QueueItem([], nowMs), null);
    assert.equal(sanitizeP205L2QueueItem({ consultationId: "0", patientId: "604362" }, nowMs), null);
    assert.equal(sanitizeP205L2QueueItem({ consultationId: "138902", patientId: "abc" }, nowMs), null);

    const pollutedItem = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad2":1},"consultationId":138902,"patientId":"604362","patientName":"  Nguyễn Văn Test  ","status":"invalid_status","addedAt":1797080000000}'
    );
    const sanitizedItem = sanitizeP205L2QueueItem(pollutedItem, nowMs);
    assert.equal({}.polluted, undefined);
    assert.equal(Object.hasOwn(sanitizedItem, "__proto__"), false);
    assert.equal(sanitizedItem.consultationId, "138902");
    assert.equal(sanitizedItem.patientId, "604362");
    assert.equal(sanitizedItem.patientName, "Nguyễn Văn Test");
    assert.equal(sanitizedItem.status, P205_L2_ITEM_STATUSES.PENDING);

    // 14-day TTL boundary
    assert.ok(
      sanitizeP205L2QueueItem(
        { consultationId: 1, patientId: 2, updatedAt: nowMs - P205_L2_QUEUE_TTL_MS },
        nowMs
      )
    );
    assert.equal(
      sanitizeP205L2QueueItem(
        { consultationId: 1, patientId: 2, updatedAt: nowMs - P205_L2_QUEUE_TTL_MS - 1 },
        nowMs
      ),
      null
    );

    // Dedupe keeps newer updatedAt & upsert merges optional metadata + resets status unless explicitly passed
    const deduped = sanitizeP205L2Queue(
      [
        { consultationId: "100", patientId: "200", patientName: "Old", updatedAt: nowMs - 5000 },
        { consultationId: "100", patientId: "200", patientName: "New", updatedAt: nowMs - 1000 },
        { consultationId: "101", patientId: "201", updatedAt: nowMs - P205_L2_QUEUE_TTL_MS - 10 },
      ],
      nowMs
    );
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0].patientName, "New");

    const seededQueue = upsertP205L2Queue(
      [],
      {
        consultationId: 138902,
        patientId: 604362,
        maHoSo: "2612110001",
        patientName: "Bệnh Nhân A",
        lichSuKyId: 3624976,
        chairId: 4564,
        chairCode: "BM055",
        chairName: "Đinh Ngọc Sơn",
        status: P205_L2_ITEM_STATUSES.WAITING_L1_DIGITAL,
        lastMessage: "Chờ ký số C1",
      },
      nowMs - 2000
    );
    const seedSnapshot = JSON.stringify(seededQueue);

    // Re-enqueue without explicit status resets status to pending & lastMessage to null while preserving metadata
    const reEnqueued = upsertP205L2Queue(
      seededQueue,
      { consultationId: 138902, patientId: 604362 },
      nowMs - 1000
    );
    assert.equal(JSON.stringify(seededQueue), seedSnapshot);
    assert.equal(reEnqueued[0].status, P205_L2_ITEM_STATUSES.PENDING);
    assert.equal(reEnqueued[0].lastMessage, null);
    assert.equal(reEnqueued[0].patientName, "Bệnh Nhân A");
    assert.equal(reEnqueued[0].chairId, 4564);
    assert.equal(reEnqueued[0].addedAt, nowMs - 2000);
    assert.equal(reEnqueued[0].updatedAt, nowMs - 1000);

    // Explicit status update preserves existing lastMessage when not passed, or updates it when passed
    const errored = upsertP205L2Queue(
      reEnqueued,
      { consultationId: 138902, status: P205_L2_ITEM_STATUSES.ERROR, lastMessage: "Mất mạng" },
      nowMs
    );
    assert.equal(errored[0].status, P205_L2_ITEM_STATUSES.ERROR);
    assert.equal(errored[0].lastMessage, "Mất mạng");

    // 100-item LRU cap + tie-breaking
    let largeQueue = [];
    for (let i = 1; i <= 105; i += 1) {
      largeQueue = upsertP205L2Queue(
        largeQueue,
        { consultationId: 1000 + i, patientId: 5000 + i },
        nowMs + i
      );
    }
    assert.equal(largeQueue.length, P205_L2_QUEUE_MAX_ENTRIES);
    assert.equal(largeQueue[0].consultationId, "1105");
    assert.equal(largeQueue.some((e) => e.consultationId === "1001"), false);
    assert.equal(largeQueue.some((e) => e.consultationId === "1005"), false);
    assert.equal(largeQueue.some((e) => e.consultationId === "1006"), true);

    const removed = removeP205L2QueueItem(largeQueue, 1105, nowMs + 200);
    assert.equal(removed.length, 99);
    assert.equal(removed.some((e) => e.consultationId === "1105"), false);

    // Batch state sanitization
    const pollutedBatch = JSON.parse(
      '{"__proto__":{"badBatch":true},"running":true,"total":5,"completed":2,"assignedCount":1,"alreadySignedCount":1,"waitingL1Count":0,"failedCount":-3,"authStopped":false,"currentPatientId":604362,"currentConsultationId":"138902","currentPatientName":"  BN Test  ","startedAt":1797080000000}'
    );
    const cleanBatch = sanitizeP205L2BatchState(pollutedBatch);
    assert.equal({}.badBatch, undefined);
    assert.deepEqual(cleanBatch, {
      running: true,
      total: 5,
      completed: 2,
      assignedCount: 1,
      alreadySignedCount: 1,
      waitingL1Count: 0,
      failedCount: 0,
      authStopped: false,
      currentPatientId: "604362",
      currentConsultationId: "138902",
      currentPatientName: "BN Test",
      lastMessage: null,
      startedAt: 1797080000000,
      finishedAt: null,
    });

    // computeP205L2QueueDisplay states (including historical timestamps not pruned)
    const emptyDisplay = computeP205L2QueueDisplay({ queue: [], hasAuthToken: true });
    assert.equal(emptyDisplay.badgeText, "Chưa có BN");
    assert.equal(emptyDisplay.canRunBatch, false);
    assert.equal(emptyDisplay.canClear, false);
    assert.equal(emptyDisplay.buttonText, "Gán ký Chủ tọa tất cả (0)");

    const oldQueue = [{ consultationId: "138902", patientId: "604362", updatedAt: 1000 }];
    const noAuthDisplay = computeP205L2QueueDisplay({ queue: oldQueue, hasAuthToken: false });
    assert.equal(noAuthDisplay.badgeText, "Chờ gán C2: 1");
    assert.equal(noAuthDisplay.canRunBatch, false);
    assert.equal(noAuthDisplay.canClear, true);

    const readyDisplay = computeP205L2QueueDisplay({ queue: oldQueue, hasAuthToken: true });
    assert.equal(readyDisplay.canRunBatch, true);
    assert.equal(readyDisplay.buttonText, "Gán ký Chủ tọa tất cả (1)");

    const runningDisplay = computeP205L2QueueDisplay({
      queue: oldQueue,
      batchState: cleanBatch,
      hasAuthToken: true,
    });
    assert.equal(runningDisplay.running, true);
    assert.equal(runningDisplay.badgeText, "Đang chạy 2/5");
    assert.equal(runningDisplay.canRunBatch, false);
    assert.equal(runningDisplay.canClear, false);
    assert.equal(runningDisplay.buttonText, "Đang gán C2 (2/5)...");
    assert.ok(runningDisplay.summaryText.includes("BN Test"));

    // computeConsultationExtractDisplay additive L2 fields
    const l1OnlySigned = computeConsultationExtractDisplay({
      checked: true,
      hasConsultations: true,
      hasUnsignedExtract: false,
      latestConsultation: {
        id: "138902",
        signerName: "BS Thư Ký",
        level1DigitallySigned: true,
        level2Signed: false,
        chair: { id: 4564, code: "BM055", name: "Đinh Ngọc Sơn" },
      },
      queue: [{ consultationId: "138902" }],
    });
    assert.equal(l1OnlySigned.badgeText, "Đã gán ký");
    assert.equal(l1OnlySigned.level1DigitallySigned, true);
    assert.equal(l1OnlySigned.level2Signed, false);
    assert.equal(l1OnlySigned.canEnqueueL2, true);
    assert.equal(l1OnlySigned.inQueue, true);
    assert.equal(l1OnlySigned.chairDisplay, "BM055 - Đinh Ngọc Sơn");

    const l2Done = computeConsultationExtractDisplay({
      checked: true,
      hasConsultations: true,
      hasUnsignedExtract: false,
      latestConsultation: {
        id: "138902",
        level1DigitallySigned: true,
        level2Signed: true,
      },
    });
    assert.equal(l2Done.level2Signed, true);
    assert.equal(l2Done.canEnqueueL2, false);
  });

  it("6. verifies strict === re-export identity, shared purity, and popup.js bundle budget", () => {
    for (const exportName of [
      "computeP205L2QueueDisplay",
      "getP205L2BatchStateStorageKey",
      "getP205L2QueueStorageKey",
      "removeP205L2QueueItem",
      "sanitizeP205L2BatchState",
      "sanitizeP205L2Queue",
      "sanitizeP205L2QueueItem",
      "upsertP205L2Queue",
    ]) {
      assert.strictEqual(
        consultationDomain[exportName],
        uiHelpers[exportName],
        `${exportName} must be strictly === identical between ui-helpers.js and consultation-domain.js`
      );
    }

    // ui-helpers.js must never import any *-domain.js (only constants.js + url-parser.js)
    const uiImports = extractStaticImports(path.join(SHARED_DIR, "ui-helpers.js"))
      .imports.map((p) => path.basename(p))
      .sort();
    assert.deepEqual(uiImports, ["constants.js", "url-parser.js"]);

    // Shared layer purity: zero window / document / chrome tokens in non-comment code
    for (const fileName of ["constants.js", "url-parser.js", "ui-helpers.js", "consultation-domain.js"]) {
      const source = fs.readFileSync(path.join(SHARED_DIR, fileName), "utf8");
      const codeOnly = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      assert.equal(
        /\b(window|document|chrome(?!-extension:))\b/.test(codeOnly),
        false,
        `${fileName} must remain pure without window/document/chrome`
      );
    }

    // popup.js static import graph budget: <= 8 modules, < 500 KB, zero consultation-domain.js
    const visited = new Map();
    const stack = [path.join(EXTENSION_ROOT, "src/popup/popup.js")];
    while (stack.length > 0) {
      const current = stack.pop();
      if (visited.has(current)) {
        continue;
      }
      const { source, imports } = extractStaticImports(current);
      visited.set(current, Buffer.byteLength(source, "utf8"));
      for (const dep of imports) {
        stack.push(dep);
      }
    }
    const totalBytes = Array.from(visited.values()).reduce((sum, n) => sum + n, 0);
    assert.ok(visited.size <= 8, `Expected <= 8 modules in popup.js graph, got ${visited.size}`);
    assert.ok(
      totalBytes < 500 * 1024,
      `Expected < 500 KB total static source in popup.js graph, got ${(totalBytes / 1024).toFixed(1)} KB`
    );
    assert.equal(
      visited.has(path.join(SHARED_DIR, "consultation-domain.js")),
      false,
      "popup.js static graph must not import consultation-domain.js"
    );
  });
});
