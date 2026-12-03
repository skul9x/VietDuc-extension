import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ALL_FOUR_FORM_SPECS,
  APPOINTMENT_FORM_CODE,
  DISCHARGE_CERT_FORM_CODE,
  DISCHARGE_FOUR_FORM_SPECS,
  DISCHARGE_MODES,
  FOUR_FORM_SPECS_BY_MODE,
  LOGIN_SIGN_PERMISSION_ID,
  MESSAGE_TYPES,
  PRESCRIPTION_FORM_CODE,
  PRESCRIPTION_REPORT_CODE,
  PRESCRIPTION_REPORT_ID,
  REFERRAL_FORM_CODE,
  REFERRAL_FOUR_FORM_SPECS,
  SURGERY_CERT_FORM_CODE,
} from "../src/shared/constants.js";
import {
  computeFourFormsDisplay,
  computeReferralFourFormsDisplay,
  extractFourFormStatuses,
  getFourFormSpecsForMode,
  selectFourReferralForms,
  selectModeForms,
} from "../src/shared/referral-domain.js";
import {
  computeCoverSheetDisplay,
  computeMucADisplay,
} from "../src/shared/ui-helpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

function makeSignedDetails({
  id = 3415085,
  nguoiKyId = 11152,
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

function makeDualModePhieuIn({
  p036Entries = [
    {
      baoCaoId: 128,
      maBaoCao: "EMR_BA070",
      maPhieu: "P036",
      soPhieu: "566701",
      soCapKy: 2,
      trangThai: 0,
      lichSuKyId: null,
      dsChuKy: [],
    },
  ],
  p060Entries = [
    {
      baoCaoId: 130,
      maBaoCao: "giay_chung_nhan_phau_thuat",
      maPhieu: "P060",
      soPhieu: "20389027",
      soCapKy: 2,
      trangThai: 0,
      lichSuKyId: null,
      dsChuKy: [],
      ten1: "08052021.T",
      ten2: "[VD1.T] Rút đinh/tháo phương tiện kết hợp xương",
      thoiGianThucHien: "2026-12-01T15:44:19+07:00",
    },
  ],
  p1324Entries = [
    {
      baoCaoId: 53,
      maBaoCao: "EMR_BA125",
      maPhieu: "P1324",
      soPhieu: "566701",
      soCapKy: 1,
      trangThai: 0,
      lichSuKyId: null,
      dsChuKy: [],
    },
  ],
  p054Entries = [],
  p025Entries = [
    {
      baoCaoId: 124,
      maBaoCao: "don_thuoc",
      maPhieu: "P025",
      soPhieu: "2889428",
      soCapKy: 1,
      trangThai: 0,
      lichSuKyId: null,
      dsChuKy: [],
      ten1: "Lê Văn Bình",
      ten2: "Đơn thuốc nhà thuốc",
      thoiGianThucHien: "2026-12-03T15:21:19+07:00",
    },
  ],
  omitForms = [],
  includeDecoys = true,
} = {}) {
  const omitted = new Set(omitForms);
  const data = [];

  if (!omitted.has("P036")) {
    data.push({
      id: 155,
      ma: "P036",
      baoCaoId: 128,
      maBaoCao: "EMR_BA070",
      dsSoPhieu: p036Entries,
    });
  }
  if (!omitted.has("P060")) {
    data.push({
      id: 130,
      ma: "P060",
      baoCaoId: 130,
      maBaoCao: "giay_chung_nhan_phau_thuat",
      dsSoPhieu: p060Entries,
    });
  }
  if (!omitted.has("P1324")) {
    data.push({
      id: 53,
      ma: "P1324",
      baoCaoId: 53,
      maBaoCao: "EMR_BA125",
      dsSoPhieu: p1324Entries,
    });
  }
  if (!omitted.has("P054")) {
    data.push({
      id: 7,
      ma: "P054",
      baoCaoId: 7,
      maBaoCao: "EMR_BA072",
      dsSoPhieu: p054Entries,
    });
  }
  if (!omitted.has("P025")) {
    data.push({
      id: 91,
      ma: "P025",
      ten: "Đơn thuốc [HC - RV]",
      baoCaoId: 124,
      maBaoCao: "don_thuoc",
      dsSoPhieu: p025Entries,
    });
  }
  if (includeDecoys) {
    data.push(
      {
        id: 71,
        ma: "P265",
        baoCaoId: 71,
        maBaoCao: "bang_ke_thuoc",
        ten: "Bảng kê chi phí thuốc trong Phẫu thuật",
        dsSoPhieu: [
          {
            baoCaoId: 71,
            maBaoCao: "bang_ke_thuoc",
            maPhieu: "P265",
            soPhieu: "990011",
            trangThai: 10,
            lichSuKyId: 777111,
            dsChuKy: makeSignedDetails({ id: 777111 }),
          },
        ],
      },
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
            trangThai: 10,
            lichSuKyId: 777222,
          },
        ],
      },
      {
        id: 310,
        ma: "P597",
        baoCaoId: 310,
        maBaoCao: "EMR_BA310",
        dsSoPhieu: [
          {
            baoCaoId: 310,
            maBaoCao: "EMR_BA310",
            maPhieu: "P597",
            soPhieu: "999111",
            trangThai: 10,
            lichSuKyId: 888111,
          },
        ],
      },
      {
        id: 346,
        ma: "P607",
        baoCaoId: 346,
        maBaoCao: "EMR_BA346",
        dsSoPhieu: [
          {
            baoCaoId: 346,
            maBaoCao: "EMR_BA346",
            maPhieu: "P607",
            soPhieu: "999222",
            trangThai: 10,
            lichSuKyId: 888222,
          },
        ],
      }
    );
  }

  return { code: 0, data };
}

describe("v5.3 Phase 01: Mode-Driven Domain (P025), Mục A View-Model & Dual-Mode Form Spec", () => {
  it("1. verifies shared module purity and frozen dual-mode P025/4-form constants", () => {
    for (const fileName of ["constants.js", "referral-domain.js", "ui-helpers.js"]) {
      const source = fs.readFileSync(path.join(SHARED_DIR, fileName), "utf8");
      const codeOnly = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      assert.equal(
        /\b(window|document|chrome)\b/.test(codeOnly),
        false,
        `${fileName} must not contain window/document/chrome tokens`
      );
      assert.equal(/\bfetch\s*\(/.test(codeOnly), false, `${fileName} must not call fetch`);
    }

    assert.equal(PRESCRIPTION_FORM_CODE, "P025");
    assert.equal(PRESCRIPTION_REPORT_CODE, "don_thuoc");
    assert.equal(PRESCRIPTION_REPORT_ID, 124);
    assert.equal(MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS, "SIGN_DISCHARGE_FOUR_FORMS");

    assert.equal(Object.isFrozen(REFERRAL_FOUR_FORM_SPECS), true);
    assert.equal(Object.isFrozen(DISCHARGE_FOUR_FORM_SPECS), true);
    assert.equal(Object.isFrozen(FOUR_FORM_SPECS_BY_MODE), true);
    assert.equal(Object.isFrozen(ALL_FOUR_FORM_SPECS), true);

    assert.deepEqual(
      DISCHARGE_FOUR_FORM_SPECS.map((s) => s.key),
      [DISCHARGE_CERT_FORM_CODE, SURGERY_CERT_FORM_CODE, APPOINTMENT_FORM_CODE, PRESCRIPTION_FORM_CODE]
    );
    assert.deepEqual(
      REFERRAL_FOUR_FORM_SPECS.map((s) => s.key),
      [DISCHARGE_CERT_FORM_CODE, SURGERY_CERT_FORM_CODE, APPOINTMENT_FORM_CODE, REFERRAL_FORM_CODE]
    );
    assert.deepEqual(
      ALL_FOUR_FORM_SPECS.map((s) => s.key),
      [
        DISCHARGE_CERT_FORM_CODE,
        SURGERY_CERT_FORM_CODE,
        APPOINTMENT_FORM_CODE,
        REFERRAL_FORM_CODE,
        PRESCRIPTION_FORM_CODE,
      ]
    );

    // Shared first-three spec objects must be identical frozen references without duplication
    assert.strictEqual(DISCHARGE_FOUR_FORM_SPECS[0], REFERRAL_FOUR_FORM_SPECS[0]);
    assert.strictEqual(DISCHARGE_FOUR_FORM_SPECS[1], REFERRAL_FOUR_FORM_SPECS[1]);
    assert.strictEqual(DISCHARGE_FOUR_FORM_SPECS[2], REFERRAL_FOUR_FORM_SPECS[2]);

    const p025Spec = DISCHARGE_FOUR_FORM_SPECS[3];
    assert.equal(Object.isFrozen(p025Spec), true);
    assert.deepEqual(p025Spec, {
      key: "P025",
      formCode: "P025",
      reportCode: "don_thuoc",
      reportId: 124,
      label: "Đơn thuốc",
      shortLabel: "P025",
      signerGroup: "jwt",
      permissionId: LOGIN_SIGN_PERMISSION_ID,
      multiItem: true,
      responseShape: "array",
      required: false,
    });

    assert.strictEqual(FOUR_FORM_SPECS_BY_MODE[DISCHARGE_MODES.RA_VIEN], DISCHARGE_FOUR_FORM_SPECS);
    assert.strictEqual(
      FOUR_FORM_SPECS_BY_MODE[DISCHARGE_MODES.CHUYEN_TUYEN],
      REFERRAL_FOUR_FORM_SPECS
    );
    assert.strictEqual(getFourFormSpecsForMode("ra_vien"), DISCHARGE_FOUR_FORM_SPECS);
    assert.strictEqual(getFourFormSpecsForMode("chuyen_tuyen"), REFERRAL_FOUR_FORM_SPECS);
    assert.strictEqual(getFourFormSpecsForMode(null), DISCHARGE_FOUR_FORM_SPECS);

    assert.throws(() => {
      p025Spec.label = "Mutated";
    }, TypeError);
  });

  it("2. extracts single/multi P025 prescriptions, BN 566701 missing P1324, decoys, and dual-mode summaries in one pass", () => {
    // BN 566701 scenario: P036 + P060 + P025 present, P1324 omitted, decoys present
    const bn566701Payload = makeDualModePhieuIn({
      omitForms: ["P1324"],
      p025Entries: [
        {
          baoCaoId: 124,
          maBaoCao: "don_thuoc",
          maPhieu: "P025",
          soPhieu: "2889428",
          soCapKy: 1,
          trangThai: 0,
          lichSuKyId: null,
          dsChuKy: [],
          ten1: "Lê Văn Bình",
          ten2: "Đơn thuốc nhà thuốc",
          thoiGianThucHien: "2026-12-03T15:21:19+07:00",
        },
      ],
    });

    const selectedRx = selectModeForms(bn566701Payload, DISCHARGE_FOUR_FORM_SPECS);
    assert.equal(selectedRx.P036.entries.length, 1);
    assert.equal(selectedRx.P060.entries.length, 1);
    assert.equal(selectedRx.P1324, null);
    assert.equal(selectedRx.P025.entries.length, 1);
    assert.equal(selectedRx.P025.entries[0].soPhieu, "2889428");
    assert.equal(selectedRx.P265, undefined);

    // Legacy wrapper must still select strictly referral 4 forms
    const selectedReferral = selectFourReferralForms(bn566701Payload);
    assert.deepEqual(Object.keys(selectedReferral), ["P036", "P060", "P1324", "P054"]);

    const raVienStatus = extractFourFormStatuses({
      phieuInPayload: bn566701Payload,
      mode: DISCHARGE_MODES.RA_VIEN,
    });
    assert.equal(raVienStatus.forms.P025.exists, true);
    assert.equal(raVienStatus.forms.P025.totalCount, 1);
    assert.equal(raVienStatus.forms.P025.signedCount, 0);
    assert.equal(raVienStatus.forms.P025.signed, false);
    assert.equal(raVienStatus.forms.P025.unsignedItems.length, 1);
    assert.equal(raVienStatus.forms.P1324.exists, false);
    assert.equal(raVienStatus.existingFormsCount, 3);
    assert.equal(raVienStatus.signedFormsCount, 0);
    assert.equal(raVienStatus.allFourSigned, false);

    // Multi-Rx (1/2 signed) + simultaneous P054 signed -> verify modeSummaries
    const multiPayload = makeDualModePhieuIn({
      p036Entries: [
        {
          maPhieu: "P036",
          soPhieu: "566701",
          trangThai: 10,
          lichSuKyId: 101,
          dsChuKy: makeSignedDetails({ id: 101 }),
        },
      ],
      p060Entries: [
        {
          maPhieu: "P060",
          soPhieu: "20389027",
          trangThai: 10,
          lichSuKyId: 102,
          dsChuKy: makeSignedDetails({ id: 102 }),
        },
      ],
      p1324Entries: [
        {
          maPhieu: "P1324",
          soPhieu: "566701",
          trangThai: 10,
          lichSuKyId: 103,
          dsChuKy: makeSignedDetails({ id: 103 }),
        },
      ],
      p054Entries: [
        {
          maPhieu: "P054",
          soPhieu: "47780",
          trangThai: 10,
          lichSuKyId: 104,
          dsChuKy: makeSignedDetails({ id: 104, tenNguoiKy: "Vũ Văn Cường" }),
          ten1: "Bệnh viện Đa khoa Vĩnh Phúc",
        },
      ],
      p025Entries: [
        {
          maPhieu: "P025",
          soPhieu: "2889428",
          trangThai: 10,
          lichSuKyId: 3415085,
          dsChuKy: makeSignedDetails({ id: 3415085, tenNguoiKy: "Lê Văn Bình" }),
          thoiGianThucHien: "2026-12-03T15:21:19+07:00",
        },
        {
          maPhieu: "P025",
          soPhieu: "2889429",
          trangThai: 0,
          lichSuKyId: null,
          dsChuKy: [],
          thoiGianThucHien: "2026-12-03T15:22:00+07:00",
        },
      ],
    });
    const referralList = [{ id: 47780, soPhieu: "47780/2026/GCT" }];

    // Default mode (omitted) preserves CHUYEN_TUYEN top-level counts while populating both modeSummaries
    const defaultModeStatus = extractFourFormStatuses({
      phieuInPayload: multiPayload,
      referralList,
    });
    assert.equal(defaultModeStatus.existingFormsCount, 4);
    assert.equal(defaultModeStatus.signedFormsCount, 4);
    assert.equal(defaultModeStatus.allFourSigned, true);
    assert.deepEqual(defaultModeStatus.modeSummaries[DISCHARGE_MODES.CHUYEN_TUYEN], {
      signedFormsCount: 4,
      existingFormsCount: 4,
      allFourSigned: true,
    });
    assert.deepEqual(defaultModeStatus.modeSummaries[DISCHARGE_MODES.RA_VIEN], {
      signedFormsCount: 3,
      existingFormsCount: 4,
      allFourSigned: false,
    });
    assert.equal(defaultModeStatus.forms.P025.totalCount, 2);
    assert.equal(defaultModeStatus.forms.P025.signedCount, 1);
    assert.equal(defaultModeStatus.forms.P025.signed, false);
    assert.equal(defaultModeStatus.forms.P025.signedItems[0].soPhieu, "2889428");
    assert.equal(defaultModeStatus.forms.P025.unsignedItems[0].soPhieu, "2889429");

    // Both P025 prescriptions signed -> RA_VIEN reaches 4/4 signed
    const bothSignedPayload = makeDualModePhieuIn({
      ...multiPayload,
      p036Entries: [
        { maPhieu: "P036", soPhieu: "566701", trangThai: 10, lichSuKyId: 101 },
      ],
      p060Entries: [
        { maPhieu: "P060", soPhieu: "20389027", trangThai: 10, lichSuKyId: 102 },
      ],
      p1324Entries: [
        { maPhieu: "P1324", soPhieu: "566701", trangThai: 10, lichSuKyId: 103 },
      ],
      p025Entries: [
        {
          maPhieu: "P025",
          soPhieu: "2889428",
          trangThai: 10,
          lichSuKyId: 3415085,
          dsChuKy: makeSignedDetails({ id: 3415085, tenNguoiKy: "Lê Văn Bình" }),
          thoiGianThucHien: "2026-12-03T15:21:19+07:00",
        },
        {
          maPhieu: "P025",
          soPhieu: "2889429",
          trangThai: 10,
          lichSuKyId: 3415086,
          dsChuKy: makeSignedDetails({ id: 3415086, tenNguoiKy: "Lê Văn Bình" }),
          thoiGianThucHien: "2026-12-03T15:25:00+07:00",
        },
      ],
    });
    const allRxSignedStatus = extractFourFormStatuses({
      phieuInPayload: bothSignedPayload,
      mode: DISCHARGE_MODES.RA_VIEN,
    });
    assert.equal(allRxSignedStatus.forms.P025.totalCount, 2);
    assert.equal(allRxSignedStatus.forms.P025.signedCount, 2);
    assert.equal(allRxSignedStatus.forms.P025.signed, true);
    assert.equal(allRxSignedStatus.forms.P025.signerName, "Lê Văn Bình");
    assert.equal(allRxSignedStatus.allFourSigned, true);

    // Missing P025 entirely
    const missingRxStatus = extractFourFormStatuses({
      phieuInPayload: makeDualModePhieuIn({ omitForms: ["P025"] }),
      mode: DISCHARGE_MODES.RA_VIEN,
    });
    assert.equal(missingRxStatus.forms.P025.exists, false);
    assert.equal(missingRxStatus.forms.P025.totalCount, 0);
    assert.equal(missingRxStatus.forms.P025.signed, false);
    assert.equal(missingRxStatus.allFourSigned, false);
  });

  it("3. reduces computeFourFormsDisplay across RA_VIEN and CHUYEN_TUYEN state matrices", () => {
    // Unchecked RA_VIEN
    const rvUnchecked = computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      checked: false,
    });
    assert.equal(rvUnchecked.mode, DISCHARGE_MODES.RA_VIEN);
    assert.equal(rvUnchecked.titleText, "4 tờ Ra viện");
    assert.equal(rvUnchecked.fourthFormCode, "P025");
    assert.equal(rvUnchecked.headerBadgeText, "Chưa kiểm tra");
    assert.equal(rvUnchecked.headerBadgeTone, "badge-muted");
    assert.equal(rvUnchecked.buttonText, "Gán kí 4 tờ ra viện");
    assert.equal(rvUnchecked.buttonDisabledReason, null);
    assert.deepEqual(rvUnchecked.subBadges, {
      P036: { text: "P036: Chưa kiểm tra", tone: "badge-muted", tooltip: "P036 — Giấy ra viện: Chưa kiểm tra" },
      P060: { text: "P060: Chưa kiểm tra", tone: "badge-muted", tooltip: "P060 — Giấy chứng nhận PT: Chưa kiểm tra" },
      P1324: { text: "P1324: Chưa kiểm tra", tone: "badge-muted", tooltip: "P1324 — Giấy hẹn khám: Chưa kiểm tra" },
      P025: { text: "P025: Chưa kiểm tra", tone: "badge-muted", tooltip: "P025 — Đơn thuốc: Chưa kiểm tra" },
    });

    // Missing P025 highlights "Thiếu P025" and "P025: Chưa có đơn"
    const rvMissingRx = computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      checked: true,
      allFourSigned: true, // stale flag from opposite mode must be ignored
      forms: {
        P036: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P060: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P1324: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
        P025: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
        P054: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
      },
    });
    assert.equal(rvMissingRx.allFourSigned, false);
    assert.equal(rvMissingRx.signedFormsCount, 2);
    assert.equal(rvMissingRx.headerBadgeText, "Thiếu P025");
    assert.equal(rvMissingRx.headerBadgeTone, "badge-warn");
    assert.deepEqual(rvMissingRx.subBadges.P1324, {
      text: "P1324: Không có",
      tone: "badge-muted",
      tooltip: "P1324 — Giấy hẹn khám: Không có",
    });
    assert.deepEqual(rvMissingRx.subBadges.P025, {
      text: "P025: Chưa có đơn",
      tone: "badge-warn",
      tooltip: "P025 — Đơn thuốc: Chưa có đơn",
    });
    assert.equal(rvMissingRx.subBadges.P054, undefined);
    assert.equal(rvMissingRx.buttonText, "Gán kí 4 tờ ra viện");
    assert.equal(rvMissingRx.buttonDisabledReason, null);

    // Multi-Rx progress + strict Option B lock when P1324 is missing even if 3/3 existing are signed
    const rvPartialRx = computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      checked: true,
      forms: {
        P036: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P060: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P1324: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
        P025: { exists: true, signed: false, totalCount: 2, signedCount: 1 },
      },
    });
    assert.equal(rvPartialRx.allFourSigned, false);
    assert.equal(rvPartialRx.headerBadgeText, "2/4 đã ký");
    assert.equal(rvPartialRx.headerBadgeTone, "badge-warn");
    assert.deepEqual(rvPartialRx.subBadges.P025, {
      text: "P025: 1/2 đã ký",
      tone: "badge-warn",
      tooltip: "P025 — Đơn thuốc: 1/2 đã ký",
    });

    const rvMissingP1324Only = computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      checked: true,
      forms: {
        P036: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P060: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P1324: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
        P025: { exists: true, signed: true, totalCount: 2, signedCount: 2 },
      },
    });
    assert.equal(rvMissingP1324Only.allFourSigned, false);
    assert.equal(rvMissingP1324Only.headerBadgeText, "3/4 đã ký");
    assert.deepEqual(rvMissingP1324Only.subBadges.P025, {
      text: "P025: 2/2 đã ký",
      tone: "badge-ok",
      tooltip: "P025 — Đơn thuốc: 2/2 đã ký",
    });
    assert.equal(rvMissingP1324Only.buttonDisabledReason, null);

    // Error precedes missing P025
    const rvError = computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      checked: true,
      failedForm: "P025",
      forms: {
        P036: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P060: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P1324: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P025: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
      },
    });
    assert.equal(rvError.headerBadgeText, "Lỗi ở P025");
    assert.equal(rvError.headerBadgeTone, "badge-error");
    assert.deepEqual(rvError.subBadges.P025, {
      text: "P025: Lỗi",
      tone: "badge-error",
      tooltip: "P025 — Đơn thuốc: Lỗi",
    });

    // Strict 4/4 signed in RA_VIEN locks button
    const rvAllSigned = computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      checked: true,
      forms: {
        P036: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P060: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P1324: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P025: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
      },
    });
    assert.equal(rvAllSigned.allFourSigned, true);
    assert.equal(rvAllSigned.headerBadgeText, "Đủ 4/4");
    assert.equal(rvAllSigned.headerBadgeTone, "badge-ok");
    assert.equal(rvAllSigned.buttonText, "Đã gán ký");
    assert.equal(rvAllSigned.buttonDisabledReason, "all_signed");

    // Busy state
    const rvBusy = computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      checked: true,
      busy: true,
    });
    assert.equal(rvBusy.buttonText, "Đang gán kí 4 tờ...");
    assert.equal(rvBusy.buttonDisabledReason, "busy");

    // CHUYEN_TUYEN + backwards-compatible computeReferralFourFormsDisplay
    const ctMissingP054 = computeReferralFourFormsDisplay({
      checked: true,
      forms: {
        P036: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P060: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P1324: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P054: { exists: false, signed: false, totalCount: 0, signedCount: 0 },
      },
    });
    assert.equal(ctMissingP054.mode, DISCHARGE_MODES.CHUYEN_TUYEN);
    assert.equal(ctMissingP054.titleText, "4 tờ Chuyển tuyến");
    assert.equal(ctMissingP054.fourthFormCode, "P054");
    assert.equal(ctMissingP054.headerBadgeText, "Thiếu P054");
    assert.equal(ctMissingP054.headerBadgeTone, "badge-warn");
    assert.deepEqual(ctMissingP054.subBadges.P054, {
      text: "P054: Chưa tạo",
      tone: "badge-warn",
      tooltip: "P054 — Giấy chuyển tuyến: Chưa tạo",
    });
    assert.equal(ctMissingP054.buttonText, "Gán kí 4 tờ chuyển tuyến");
  });

  it("4. decouples Mục A [HC] from computeCoverSheetDisplay and verifies all 6 computeMucADisplay states", () => {
    // computeCoverSheetDisplay must ignore unsigned Mục A and omit mucABadge
    const signedCoverSheet = computeCoverSheetDisplay({
      checked: true,
      coverSheet: { signed: true },
      mucB: { exists: true, signed: true },
      mucA: { exists: true, signed: false },
    });
    assert.equal(signedCoverSheet.allSigned, true);
    assert.equal(signedCoverSheet.badgeText, "Đã gán ký");
    assert.equal(signedCoverSheet.badgeTone, "badge-ok");
    assert.equal(signedCoverSheet.buttonText, "Đã gán ký");
    assert.equal("mucABadge" in signedCoverSheet, false);
    assert.deepEqual(signedCoverSheet.p478Badge, { text: "P478: Đã ký", tone: "badge-ok" });
    assert.deepEqual(signedCoverSheet.mucBBadge, { text: "Mục B (P116): Đã ký", tone: "badge-ok" });

    // Partial Mục B still warns on P478 + Mục B
    const partialCover = computeCoverSheetDisplay({
      checked: true,
      partial: true,
      coverSheet: { signed: true },
      mucB: { exists: true, signed: false },
    });
    assert.equal(partialCover.allSigned, false);
    assert.equal(partialCover.badgeText, "Thiếu Mục B (P116)");
    assert.equal(partialCover.badgeTone, "badge-warn");

    // 1. loading
    const loadingState = computeMucADisplay({
      loading: true,
      checked: false,
      exists: false,
      signed: false,
    });
    assert.equal(loadingState.badgeText, "Đang kiểm tra...");
    assert.equal(loadingState.badgeTone, "badge-muted");
    assert.deepEqual(loadingState.subBadge, {
      text: "Mục A [HC]: Đang kiểm tra...",
      tone: "badge-muted",
    });
    assert.equal(loadingState.infoText, "Đang kiểm tra trạng thái Mục A [HC] (P123)...");
    assert.equal(loadingState.openButtonText, "Mở Mục A [HC]");

    // 2. unchecked (including busy Tab 1 state passed unintentionally — must remain decoupled)
    const uncheckedState = computeMucADisplay({
      checked: false,
      busy: true,
    });
    assert.equal(uncheckedState.badgeText, "Chưa kiểm tra");
    assert.equal(uncheckedState.badgeTone, "badge-muted");
    assert.deepEqual(uncheckedState.subBadge, {
      text: "Mục A [HC]: Chưa kiểm tra",
      tone: "badge-muted",
    });
    assert.equal(uncheckedState.infoText, "Chưa kiểm tra Mục A [HC] (P123)");

    // 3. checked + error + !exists
    const errorState = computeMucADisplay({
      checked: true,
      error: "Không kết nối được máy chủ HIS",
      mucA: { exists: false, signed: false },
    });
    assert.equal(errorState.badgeText, "Lỗi kiểm tra");
    assert.equal(errorState.badgeTone, "badge-warn");
    assert.deepEqual(errorState.subBadge, {
      text: "Mục A [HC]: Lỗi kiểm tra",
      tone: "badge-warn",
    });
    assert.equal(errorState.infoText, "Không kết nối được máy chủ HIS");

    // 4. checked + !exists
    const missingState = computeMucADisplay({
      checked: true,
      mucA: { exists: false, signed: false },
    });
    assert.equal(missingState.exists, false);
    assert.equal(missingState.signed, false);
    assert.equal(missingState.badgeText, "Không có");
    assert.equal(missingState.badgeTone, "badge-muted");
    assert.deepEqual(missingState.subBadge, {
      text: "Mục A [HC]: Không có",
      tone: "badge-muted",
    });
    assert.equal(missingState.infoText, "Bệnh án không có Mục A Ngoại khoa (P123)");

    // 5. checked + exists + !signed
    const unsignedState = computeMucADisplay({
      checked: true,
      mucA: { exists: true, signed: false },
    });
    assert.equal(unsignedState.exists, true);
    assert.equal(unsignedState.signed, false);
    assert.equal(unsignedState.badgeText, "Thiếu Mục A [HC]");
    assert.equal(unsignedState.badgeTone, "badge-warn");
    assert.deepEqual(unsignedState.subBadge, {
      text: "Mục A [HC]: Chưa ký",
      tone: "badge-warn",
    });
    assert.equal(
      unsignedState.infoText,
      "Mục A [HC] (P123) chưa được ký — bấm Mở Mục A [HC] để xử lý"
    );

    // 6. checked + exists + signed (with and without signerName)
    const signedWithName = computeMucADisplay({
      checked: true,
      mucA: { exists: true, signed: true, signerName: "Lê Văn Bình" },
    });
    assert.equal(signedWithName.exists, true);
    assert.equal(signedWithName.signed, true);
    assert.equal(signedWithName.badgeText, "Đã ký");
    assert.equal(signedWithName.badgeTone, "badge-ok");
    assert.deepEqual(signedWithName.subBadge, {
      text: "Mục A [HC]: Đã ký",
      tone: "badge-ok",
    });
    assert.equal(signedWithName.infoText, "Mục A [HC] (P123) đã ký — Lê Văn Bình");

    const signedNoName = computeMucADisplay({
      checked: true,
      exists: true,
      signed: true,
    });
    assert.equal(signedNoName.badgeText, "Đã ký");
    assert.equal(signedNoName.infoText, "Mục A [HC] (P123) đã ký");
  });
});
