import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COVER_SHEET_DEFAULT_SIGN_LEVELS,
  COVER_SHEET_LEVEL2_PERMISSION_ID,
  COVER_SHEET_LEVEL2_SIGN_LEVEL,
  COVER_SHEET_LEVEL2_SIGN_POSITION,
  COVER_SHEET_REPORT_ID,
  DIRECTOR_SIGN_FORM_SPECS,
  DIRECTOR_SIGN_LEVEL,
  DIRECTOR_SIGN_PERMISSION_ID,
  DISCHARGE_CERT_FORM_CODE,
  DISCHARGE_MODES,
  MESSAGE_TYPES,
  REFERRAL_SIGN_PERMISSION_ID,
  SURGERY_CERT_FORM_CODE,
} from "../src/shared/constants.js";
import {
  buildCoverSheetLevel2TrinhKyPayload,
  buildTrinhKyPayload,
  extractCoverSheetSignStatus,
  findSignatureByLevel,
  flattenCoverSheetLevel2DuLieu,
  isSignatureEntryAssigned,
  resolveCoverSheetRequiredLevels,
  selectCoverSheetForm,
} from "../src/shared/cover-sheet-domain.js";
import {
  buildDirectorLevel2TrinhKyPayload,
  extractDirectorTwoFormStatus,
  extractFourFormStatuses,
  isFormEntryLevel1DigitallySigned,
  isFormEntryLevel2Assigned,
  isFormEntrySigned,
} from "../src/shared/referral-domain.js";
import {
  computeCoverSheetDisplay,
  computeDirectorTwoFormsDisplay,
} from "../src/shared/ui-helpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

function createP478Group(dsSoPhieu, { loaiKy2 = 0, dieuKienKy2 = [20] } = {}) {
  return {
    id: 1424,
    active: true,
    ma: "P478",
    ten: "Tờ bìa bệnh án Ngoại khoa [HC]",
    baoCaoId: 1002,
    maBaoCao: "EMR_BA001.1",
    kySo: true,
    khongIn: false,
    loaiKy1: 0,
    loaiKy2,
    dieuKienKy1: [20],
    dieuKienKy2,
    apiBaoCao: "api/his/v1/nb-benh-an-to-bia",
    dsSoPhieu,
  };
}

function createDecoyP035Group() {
  return {
    id: 316,
    active: true,
    ma: "P035",
    ten: "Bìa quyển Hồ sơ bệnh án",
    baoCaoId: 331,
    maBaoCao: "EMR_BA254",
    kySo: true,
    apiBaoCao: "api/his/v1/nb-benh-an-to-bia",
    dsSoPhieu: [
      {
        baoCaoId: 331,
        chuKySo: 1,
        maBaoCao: "EMR_BA254",
        maPhieu: "P035",
        soPhieu: "594441",
        trangThai: 0,
      },
    ],
  };
}

function createLevel1DsChuKy({
  id = 3553299,
  nguoiKyId = 4576,
  tenNguoiKy = "BS Nguyễn Văn A",
  trangThai = 10,
  fileSauKy = null,
  thoiGianKy = null,
} = {}) {
  return {
    chuKySo: 1,
    id,
    nguoiKyId,
    quyenKyId: 3,
    tenNguoiKy,
    trangThai,
    viTri: 1,
    fileTruocKy: "ky/2026-12-09/truoc-ky/sample/EMR_BA001.1.xml",
    fileSauKy,
    thoiGianKy,
  };
}

function createLevel2EmptyPlaceholder(id = 3553301) {
  return {
    anhKy: null,
    chuKySo: 2,
    id,
    nguoiKyId: null,
    quyenKyId: 2202,
    tenNguoiKy: null,
    fileTruocKy: "ky/2026-12-09/da-ky/sample/form.xml",
    fileSauKy: null,
    thoiGianKy: null,
    trangThai: 10,
    viTri: 1,
  };
}

function createLevel2AssignedEntry({
  id = 3553299,
  nguoiKyId = 4564,
  tenNguoiKy = "BS Lê Văn B",
  trangThai = 10,
  fileSauKy = null,
} = {}) {
  return {
    chuKySo: 2,
    id,
    nguoiKyId,
    quyenKyId: 2202,
    tenNguoiKy,
    fileTruocKy: "ky/2026-12-09/truoc-ky/sample/form.xml",
    fileSauKy,
    trangThai,
    viTri: 1,
  };
}

describe("v5.12 Phase 01: Shared Constants, Pure 2-Level P478 + Director Domain & View-Models", () => {
  it("1. verifies Level-2 P478 & Director constants, MESSAGE_TYPES, and selectCoverSheetForm enrichment", () => {
    assert.equal(COVER_SHEET_LEVEL2_SIGN_LEVEL, 2);
    assert.equal(COVER_SHEET_LEVEL2_SIGN_POSITION, 1);
    assert.equal(COVER_SHEET_LEVEL2_PERMISSION_ID, REFERRAL_SIGN_PERMISSION_ID);
    assert.equal(COVER_SHEET_LEVEL2_PERMISSION_ID, 2202);
    assert.equal(COVER_SHEET_DEFAULT_SIGN_LEVELS, 2);

    assert.equal(DIRECTOR_SIGN_LEVEL, 2);
    assert.equal(DIRECTOR_SIGN_PERMISSION_ID, REFERRAL_SIGN_PERMISSION_ID);
    assert.equal(DIRECTOR_SIGN_PERMISSION_ID, 2202);
    assert.equal(Object.isFrozen(DIRECTOR_SIGN_FORM_SPECS), true);
    assert.deepEqual(
      DIRECTOR_SIGN_FORM_SPECS.map((spec) => spec.formCode),
      [DISCHARGE_CERT_FORM_CODE, SURGERY_CERT_FORM_CODE]
    );
    assert.equal(Object.isFrozen(MESSAGE_TYPES), true);
    assert.equal(MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS, "SIGN_DIRECTOR_TWO_FORMS");

    // Decoy P035-only payload is strictly rejected.
    assert.equal(selectCoverSheetForm({ data: [createDecoyP035Group()] }), null);

    // Enriched P478 selection with chuKySo and hasLevel2Config=true.
    const selected2 = selectCoverSheetForm({
      data: [
        createDecoyP035Group(),
        createP478Group([
          {
            baoCaoId: 1002,
            chuKySo: 1,
            soCapKy: 2,
            soPhieu: "594441",
            trangThai: 10,
            lichSuKyId: 3553299,
            quyenKyTiepTheoId: 2202,
            dsChuKy: [createLevel1DsChuKy()],
          },
        ]),
      ],
    });
    assert.ok(selected2);
    assert.equal(selected2.maPhieu, "P478");
    assert.equal(selected2.baoCaoId, 1002);
    assert.equal(selected2.chuKySo, 1);
    assert.equal(selected2.soCapKy, 2);
    assert.equal(selected2.hasLevel2Config, true);
    assert.equal(selected2.quyenKyTiepTheoId, 2202);

    // Single-level group without loaiKy2/dieuKienKy2 -> hasLevel2Config: false, chuKySo: null when absent.
    const selected1 = selectCoverSheetForm({
      data: [
        createP478Group(
          [
            {
              baoCaoId: 1002,
              soCapKy: 1,
              soPhieu: "594441",
              trangThai: 0,
            },
          ],
          { loaiKy2: null, dieuKienKy2: null }
        ),
      ],
    });
    assert.ok(selected1);
    assert.equal(selected1.chuKySo, null);
    assert.equal(selected1.hasLevel2Config, false);
  });

  it("2. verifies isSignatureEntryAssigned placeholder guard, findSignatureByLevel, resolveCoverSheetRequiredLevels & extractCoverSheetSignStatus matrix", () => {
    // Direct placeholder guard matrix
    assert.equal(isSignatureEntryAssigned(null), false);
    assert.equal(isSignatureEntryAssigned([]), false);
    assert.equal(isSignatureEntryAssigned(createLevel2EmptyPlaceholder()), false);
    assert.equal(
      isSignatureEntryAssigned({ chuKySo: 2, nguoiKyId: 0, tenNguoiKy: " ", trangThai: 10 }),
      false
    );
    assert.equal(isSignatureEntryAssigned({ chuKySo: 2, nguoiKyId: 4564, trangThai: 10 }), true);
    assert.equal(isSignatureEntryAssigned({ chuKySo: 2, tenNguoiKy: "BS Lê Văn B" }), true);
    assert.equal(isSignatureEntryAssigned({ chuKySo: 2, nguoiKy: "BS Lê Văn B" }), true);
    assert.equal(isSignatureEntryAssigned({ chuKySo: 2, trangThai: 50 }), true);
    assert.equal(
      isSignatureEntryAssigned({ chuKySo: 2, fileSauKy: "ky/2026-12-09/da-ky/signed.xml" }),
      true
    );

    const sampleDsChuKy = [createLevel1DsChuKy(), createLevel2EmptyPlaceholder()];
    assert.equal(findSignatureByLevel(sampleDsChuKy, 1)?.nguoiKyId, 4576);
    assert.equal(findSignatureByLevel(sampleDsChuKy, 2)?.nguoiKyId, null);
    assert.equal(findSignatureByLevel(sampleDsChuKy, 3), null);
    assert.equal(findSignatureByLevel(null, 1), null);
    assert.equal(findSignatureByLevel(sampleDsChuKy, 0), null);

    assert.equal(resolveCoverSheetRequiredLevels({ formMeta: { soCapKy: 1 } }), 1);
    assert.equal(
      resolveCoverSheetRequiredLevels({ coverSheetData: { lichSuKy: { soCapKy: 1 } } }),
      1
    );
    assert.equal(resolveCoverSheetRequiredLevels({ formMeta: { soCapKy: 2 } }), 2);
    assert.equal(resolveCoverSheetRequiredLevels({}), 2);

    // 0/2 unsigned
    const status0of2 = extractCoverSheetSignStatus({
      formMeta: {
        soCapKy: 2,
        chuKySo: null,
        trangThai: 0,
        lichSuKyId: null,
        dsChuKy: [],
        quyenKyTiepTheoId: 3,
      },
      coverSheetData: { id: 594441, lichSuKy: null },
    });
    assert.equal(status0of2.signed, false);
    assert.equal(status0of2.level1Signed, false);
    assert.equal(status0of2.level2Signed, false);
    assert.equal(status0of2.requiredLevels, 2);
    assert.equal(status0of2.signedLevelsCount, 0);
    assert.equal(status0of2.level2Skipped, false);

    // 1/2 signed (chuKySo: 1)
    const status1of2 = extractCoverSheetSignStatus({
      formMeta: {
        soCapKy: 2,
        chuKySo: 1,
        trangThai: 10,
        lichSuKyId: 3553299,
        quyenKyTiepTheoId: 2202,
        dsChuKy: [createLevel1DsChuKy()],
      },
    });
    assert.equal(status1of2.signed, false);
    assert.equal(status1of2.level1Signed, true);
    assert.equal(status1of2.level2Signed, false);
    assert.equal(status1of2.requiredLevels, 2);
    assert.equal(status1of2.signedLevelsCount, 1);
    assert.equal(status1of2.level1SignerName, "BS Nguyễn Văn A");
    assert.equal(status1of2.level1SignerId, 4576);
    assert.equal(status1of2.level2SignerName, null);
    assert.equal(status1of2.level2SignerId, null);
    assert.equal(status1of2.signerName, "BS Nguyễn Văn A");
    assert.equal(status1of2.signerId, 4576);
    assert.equal(status1of2.lichSuKyId, 3553299);
    assert.equal(status1of2.quyenKyTiepTheoId, 2202);

    // 1/2 with empty HIS Level-2 placeholder -> STILL level2Signed: false!
    const statusPlaceholder = extractCoverSheetSignStatus({
      formMeta: {
        soCapKy: 2,
        chuKySo: 1,
        trangThai: 10,
        lichSuKyId: 3553299,
        dsChuKy: [createLevel1DsChuKy(), createLevel2EmptyPlaceholder(3553299)],
      },
      coverSheetData: {
        lichSuKy: {
          id: 3553299,
          chuKySo: 1,
          soCapKy: 2,
          trangThai: 10,
          dsChuKy: [createLevel1DsChuKy(), createLevel2EmptyPlaceholder(3553299)],
        },
      },
    });
    assert.equal(statusPlaceholder.level1Signed, true);
    assert.equal(statusPlaceholder.level2Signed, false);
    assert.equal(statusPlaceholder.signed, false);
    assert.equal(statusPlaceholder.signedLevelsCount, 1);
    assert.equal(statusPlaceholder.level2SignerName, null);
    assert.equal(statusPlaceholder.level2SignerId, null);

    // 2/2 assigned (nguoiKyId present on L2)
    const status2of2 = extractCoverSheetSignStatus({
      formMeta: {
        soCapKy: 2,
        chuKySo: 2,
        trangThai: 10,
        lichSuKyId: 3553299,
        quyenKyTiepTheoId: 2202,
        dsChuKy: [createLevel1DsChuKy(), createLevel2AssignedEntry()],
      },
    });
    assert.equal(status2of2.signed, true);
    assert.equal(status2of2.level1Signed, true);
    assert.equal(status2of2.level2Signed, true);
    assert.equal(status2of2.requiredLevels, 2);
    assert.equal(status2of2.signedLevelsCount, 2);
    assert.equal(status2of2.level2Skipped, false);
    assert.equal(status2of2.level1SignerName, "BS Nguyễn Văn A");
    assert.equal(status2of2.level2SignerName, "BS Lê Văn B");
    assert.equal(status2of2.level2SignerId, 4564);
    assert.equal(status2of2.signerName, "BS Nguyễn Văn A");
    assert.equal(status2of2.signerId, 4576);
    assert.equal(status2of2.fileTruocKy, "ky/2026-12-09/truoc-ky/sample/EMR_BA001.1.xml");

    // soCapKy === 1 -> level2Skipped: true, signed: true once L1 signed
    const status1of1 = extractCoverSheetSignStatus({
      formMeta: {
        soCapKy: 1,
        chuKySo: 1,
        trangThai: 10,
        lichSuKyId: 3553299,
        dsChuKy: [createLevel1DsChuKy()],
      },
    });
    assert.equal(status1of1.requiredLevels, 1);
    assert.equal(status1of1.level2Skipped, true);
    assert.equal(status1of1.level1Signed, true);
    assert.equal(status1of1.level2Signed, false);
    assert.equal(status1of1.signedLevelsCount, 1);
    assert.equal(status1of1.signed, true);
  });

  it("3. verifies flattenCoverSheetLevel2DuLieu & buildCoverSheetLevel2TrinhKyPayload parity, immutability, and validation", () => {
    const rawJsonWithPollution = JSON.parse(
      JSON.stringify({
        id: 594441,
        soPhieu: "594441",
        cdTuVong: null,
        uniqKey: "should-be-stripped-in-l2",
        benhAn: { id: 594441, maCdChinh: "M51.1" },
        lichSuKy: {
          id: 3553299,
          baoCaoId: 1002,
          chuKySo: 1,
          soCapKy: 2,
          trangThai: 10,
          dsChuKy: [createLevel1DsChuKy()],
        },
        nestedObj: {
          safeKey: "ok",
        },
      }).replace(
        '"nestedObj":{',
        '"__proto__":{"polluted":true},"constructor":{"bad":1},"nestedObj":{"__proto__":{"inner":true},'
      )
    );
    const snapshotBefore = JSON.stringify(rawJsonWithPollution);

    const duLieuL2 = flattenCoverSheetLevel2DuLieu(rawJsonWithPollution);
    assert.equal(JSON.stringify(rawJsonWithPollution), snapshotBefore);
    assert.equal(Object.hasOwn(duLieuL2, "uniqKey"), false);
    assert.equal(duLieuL2.cdTuVong, null);
    assert.deepEqual(duLieuL2.duLieu1, { thanhTien: null });
    assert.equal(duLieuL2.benhAn_maCdChinh, "M51.1");
    assert.equal(duLieuL2.lichSuKy_id, 3553299);
    assert.equal(duLieuL2.lichSuKy_chuKySo, 1);
    assert.equal(duLieuL2.lichSuKy_soCapKy, 2);
    assert.equal(duLieuL2.nestedObj_safeKey, "ok");
    assert.equal({}.polluted, undefined);
    assert.equal({}.inner, undefined);
    assert.equal(Object.hasOwn(duLieuL2, "__proto__"), false);
    assert.equal(Object.hasOwn(duLieuL2, "constructor"), false);
    assert.equal(Object.hasOwn(duLieuL2, "prototype"), false);

    // Level-2 wire payload matches ki-to-bia/ capture structure
    const payloadL2 = buildCoverSheetLevel2TrinhKyPayload({
      savedCoverSheetData: rawJsonWithPollution,
      patientId: 594441,
      formMeta: { baoCaoId: 1002, soPhieu: "594441" },
      lichSuKyId: 3553299,
      nguoiKyId: 4564,
    });
    assert.equal(payloadL2.baoCaoId, COVER_SHEET_REPORT_ID);
    assert.equal(payloadL2.soPhieu, "594441");
    assert.equal(payloadL2.nbDotDieuTriId, "594441");
    assert.equal(payloadL2.khoaChiDinhId, null);
    assert.equal(payloadL2.khoaThucHienId, null);
    assert.equal(payloadL2.chuKySo, 2);
    assert.equal(payloadL2.id, 3553299);
    assert.equal(payloadL2.viTri, 1);
    assert.equal(payloadL2.nguoiKyId, 4564);
    assert.equal(Object.hasOwn(payloadL2.duLieu, "uniqKey"), false);
    assert.equal(payloadL2.duLieu.cdTuVong, null);

    // Level-1 buildTrinhKyPayload behavior remains unchanged (uniqKey present, cdTuVong: {})
    const payloadL1 = buildTrinhKyPayload({
      savedCoverSheetData: { id: 594441, cdTuVong: null },
      patientId: 594441,
      nguoiKyId: 4576,
      uuidGenerator: () => "fixed-uuid-1234",
    });
    assert.equal(payloadL1.chuKySo, 1);
    assert.equal(payloadL1.duLieu.uniqKey, "fixed-uuid-1234");
    assert.deepEqual(payloadL1.duLieu.cdTuVong, {});

    // Validation errors
    assert.throws(() => flattenCoverSheetLevel2DuLieu(null), /plain object/);
    assert.throws(
      () =>
        buildCoverSheetLevel2TrinhKyPayload({
          savedCoverSheetData: {},
          patientId: "",
          lichSuKyId: 3553299,
          nguoiKyId: 4564,
        }),
      /patientId/
    );
    assert.throws(
      () =>
        buildCoverSheetLevel2TrinhKyPayload({
          savedCoverSheetData: {},
          patientId: 594441,
          lichSuKyId: 0,
          nguoiKyId: 4564,
        }),
      /lichSuKyId/
    );
    assert.throws(
      () =>
        buildCoverSheetLevel2TrinhKyPayload({
          savedCoverSheetData: {},
          patientId: 594441,
          lichSuKyId: 3553299,
          nguoiKyId: -5,
        }),
      /nguoiKyId/
    );
  });

  it("4. verifies Director 2-form (P036, P060) domain, Gate 3B, placeholder guard & extractFourFormStatuses().directorTwoForms", () => {
    // Decision 3B: isFormEntryLevel1DigitallySigned
    assert.equal(isFormEntryLevel1DigitallySigned(null), false);
    assert.equal(isFormEntryLevel1DigitallySigned({ trangThai: 0, lichSuKyId: null, dsChuKy: [] }), false);
    // Assigned-only (trangThai: 10, no fileSauKy, no thoiGianKy) -> MUST be false!
    assert.equal(
      isFormEntryLevel1DigitallySigned({
        lichSuKyId: 3553301,
        trangThai: 10,
        dsChuKy: [createLevel1DsChuKy({ id: 3553301, trangThai: 10, fileSauKy: null, thoiGianKy: null })],
      }),
      false
    );
    // Missing lichSuKyId even with trangThai 50 -> false
    assert.equal(
      isFormEntryLevel1DigitallySigned({
        lichSuKyId: null,
        trangThai: 50,
        dsChuKy: [],
      }),
      false
    );
    // Digitally signed L1 (trangThai: 50, even with empty L2 placeholder) -> true
    assert.equal(
      isFormEntryLevel1DigitallySigned({
        chuKySo: 1,
        lichSuKyId: 3553301,
        trangThai: 50,
        dsChuKy: [
          createLevel1DsChuKy({
            id: 3553301,
            trangThai: 50,
            fileSauKy: "ky/2026-12-09/da-ky/signed.xml",
            thoiGianKy: "2026-12-09T09:24:12+07:00",
          }),
          createLevel2EmptyPlaceholder(3553301),
        ],
      }),
      true
    );
    // Accepted via fileSauKy or thoiGianKy alone
    assert.equal(
      isFormEntryLevel1DigitallySigned({
        lichSuKyId: 3553301,
        trangThai: 10,
        dsChuKy: [createLevel1DsChuKy({ id: 3553301, trangThai: 10, fileSauKy: "da-ky/a.xml" })],
      }),
      true
    );
    assert.equal(
      isFormEntryLevel1DigitallySigned({
        lichSuKyId: 3553301,
        trangThai: 10,
        dsChuKy: [
          createLevel1DsChuKy({
            id: 3553301,
            trangThai: 10,
            thoiGianKy: "2026-12-09T09:24:12+07:00",
          }),
        ],
      }),
      true
    );
    // Post-L2 capture quirk: top-level trangThai drops to 10 while L1 entry retains trangThai: 50
    assert.equal(
      isFormEntryLevel1DigitallySigned({
        chuKySo: 2,
        lichSuKyId: 3553301,
        trangThai: 10,
        dsChuKy: [
          createLevel1DsChuKy({ id: 3553301, trangThai: 50, fileSauKy: "da-ky/a.xml" }),
          createLevel2AssignedEntry({ id: 3553301 }),
        ],
      }),
      true
    );

    // isFormEntrySigned() remains unchanged (assigned-only trangThai: 10 is still true for 4-form card)
    assert.equal(
      isFormEntrySigned({
        lichSuKyId: 3553301,
        trangThai: 10,
        dsChuKy: [createLevel1DsChuKy({ id: 3553301, trangThai: 10 })],
      }),
      true
    );

    // isFormEntryLevel2Assigned ignores empty placeholder
    assert.equal(
      isFormEntryLevel2Assigned({
        chuKySo: 1,
        lichSuKyId: 3553301,
        trangThai: 50,
        dsChuKy: [
          createLevel1DsChuKy({ id: 3553301, trangThai: 50 }),
          createLevel2EmptyPlaceholder(3553301),
        ],
      }),
      false
    );
    assert.equal(
      isFormEntryLevel2Assigned({
        chuKySo: 2,
        lichSuKyId: 3553301,
        trangThai: 10,
        dsChuKy: [
          createLevel1DsChuKy({ id: 3553301, trangThai: 50 }),
          createLevel2AssignedEntry({ id: 3553301 }),
        ],
      }),
      true
    );

    // Minimal Gan-ki-thu-truong payload builder
    assert.deepEqual(
      buildDirectorLevel2TrinhKyPayload({ lichSuKyId: 3553301, nguoiKyId: 4564 }),
      { id: 3553301, chuKySo: 2, nguoiKyId: 4564 }
    );
    assert.throws(
      () => buildDirectorLevel2TrinhKyPayload({ lichSuKyId: "abc", nguoiKyId: 4564 }),
      /lichSuKyId/
    );
    assert.throws(
      () => buildDirectorLevel2TrinhKyPayload({ lichSuKyId: 3553301, nguoiKyId: 0 }),
      /nguoiKyId/
    );

    // extractDirectorTwoFormStatus: P036 assigned-only (blocked), P060 multi-item (1 ready + 1 L2 assigned)
    const p036AssignedOnly = {
      soPhieu: "594441",
      chuKySo: 1,
      lichSuKyId: 3553301,
      trangThai: 10,
      dsChuKy: [createLevel1DsChuKy({ id: 3553301, trangThai: 10 })],
    };
    const p060Ready = {
      soPhieu: "20678920",
      chuKySo: 1,
      lichSuKyId: 3553320,
      trangThai: 50,
      dsChuKy: [
        createLevel1DsChuKy({
          id: 3553320,
          trangThai: 50,
          fileSauKy: "da-ky/p060-1.xml",
          thoiGianKy: "2026-12-09T09:24:12+07:00",
        }),
        createLevel2EmptyPlaceholder(3553320),
      ],
    };
    const p060Done = {
      soPhieu: "20678921",
      chuKySo: 2,
      lichSuKyId: 3553321,
      trangThai: 10,
      dsChuKy: [
        createLevel1DsChuKy({ id: 3553321, trangThai: 50, fileSauKy: "da-ky/p060-2.xml" }),
        createLevel2AssignedEntry({ id: 3553321, nguoiKyId: 4564, tenNguoiKy: "BS Lê Văn B" }),
      ],
    };

    const mixedStatus = extractDirectorTwoFormStatus({
      P036: { signedItems: [p036AssignedOnly], unsignedItems: [] },
      P060: { signedItems: [p060Ready, p060Done], unsignedItems: [] },
    });
    assert.equal(mixedStatus.hasAnyForm, true);
    assert.equal(mixedStatus.existingCount, 3);
    assert.equal(mixedStatus.assignedCount, 1);
    assert.equal(mixedStatus.readyCount, 1);
    assert.equal(mixedStatus.blockedCount, 1);
    assert.equal(mixedStatus.allAssigned, false);
    assert.equal(mixedStatus.forms.P036.items[0].blockedReason, "LEVEL1_NOT_DIGITALLY_SIGNED");
    assert.equal(mixedStatus.forms.P060.items[0].blockedReason, null);
    assert.equal(mixedStatus.forms.P060.items[0].lichSuKyId, 3553320);
    assert.equal(mixedStatus.forms.P060.items[1].level2Assigned, true);
    assert.equal(mixedStatus.forms.P060.items[1].level2SignerName, "BS Lê Văn B");
    assert.equal(mixedStatus.forms.P060.items[1].level2SignerId, 4564);

    // Missing P060 (non-surgical patient) with P036 L2 assigned -> allAssigned: true
    const p036Done = {
      soPhieu: "594441",
      chuKySo: 2,
      lichSuKyId: 3553301,
      trangThai: 10,
      dsChuKy: [
        createLevel1DsChuKy({ id: 3553301, trangThai: 50, fileSauKy: "da-ky/p036.xml" }),
        createLevel2AssignedEntry({ id: 3553301 }),
      ],
    };
    const noSurgeryStatus = extractDirectorTwoFormStatus({
      P036: { signedItems: [p036Done], unsignedItems: [] },
      P060: { exists: false, signedItems: [], unsignedItems: [] },
    });
    assert.equal(noSurgeryStatus.existingCount, 1);
    assert.equal(noSurgeryStatus.assignedCount, 1);
    assert.equal(noSurgeryStatus.allAssigned, true);
    assert.equal(noSurgeryStatus.forms.P060.exists, false);

    // Empty forms -> allAssigned: false, hasAnyForm: false
    const emptyStatus = extractDirectorTwoFormStatus(null);
    assert.equal(emptyStatus.existingCount, 0);
    assert.equal(emptyStatus.allAssigned, false);
    assert.equal(emptyStatus.hasAnyForm, false);

    // extractFourFormStatuses attaches directorTwoForms without altering existing keys
    const phieuInPayload = {
      data: [
        {
          ma: "P036",
          baoCaoId: 128,
          maBaoCao: "EMR_BA070",
          dsSoPhieu: [p036AssignedOnly],
        },
        {
          ma: "P060",
          baoCaoId: 130,
          maBaoCao: "giay_chung_nhan_phau_thuat",
          dsSoPhieu: [p060Ready, p060Done],
        },
      ],
    };
    const fourFormAgg = extractFourFormStatuses({
      phieuInPayload,
      mode: DISCHARGE_MODES.RA_VIEN,
    });
    assert.ok(fourFormAgg.directorTwoForms);
    assert.equal(fourFormAgg.directorTwoForms.existingCount, 3);
    assert.equal(fourFormAgg.directorTwoForms.readyCount, 1);
    assert.equal(fourFormAgg.directorTwoForms.blockedCount, 1);
    assert.equal(fourFormAgg.forms.P036.signed, true);
    assert.equal(fourFormAgg.forms.P060.signed, true);
  });

  it("5. verifies Option 4A computeCoverSheetDisplay, computeDirectorTwoFormsDisplay & shared module purity", () => {
    // computeCoverSheetDisplay Option 4A states
    const unchecked = computeCoverSheetDisplay({
      directorCode: "VD01207",
      directorName: "Vũ Văn Cường",
      currentSigner: { displayLabel: "VD01186 - Trần Đình Toản" },
    });
    assert.equal(unchecked.p478Badge.text, "P478: Chưa kiểm tra");
    assert.equal(unchecked.p478Badge.tone, "badge-muted");
    assert.equal(unchecked.allSigned, false);
    assert.equal(
      unchecked.signerSummaryText,
      "Cấp 1: VD01186 - Trần Đình Toản · Cấp 2: VD01207 - Vũ Văn Cường"
    );

    const unsigned2 = computeCoverSheetDisplay({
      checked: true,
      coverSheet: { requiredLevels: 2, level1Signed: false, level2Signed: false, signed: false },
      mucB: { exists: true, signed: false },
    });
    assert.equal(unsigned2.p478Badge.text, "P478: Chưa ký");
    assert.equal(unsigned2.p478Badge.tone, "badge-warn");
    assert.equal(unsigned2.badgeText, "Chưa gán ký");
    assert.equal(unsigned2.allSigned, false);

    const level1OnlyWithMucBSigned = computeCoverSheetDisplay({
      checked: true,
      coverSheet: {
        requiredLevels: 2,
        level1Signed: true,
        level2Signed: false,
        signed: false,
        level1SignerName: "BS Nguyễn Văn A",
      },
      mucB: { exists: true, signed: true },
      directorCode: "VD01207",
      directorName: "Vũ Văn Cường",
    });
    assert.equal(level1OnlyWithMucBSigned.p478Badge.text, "P478: 1/2 cấp");
    assert.equal(level1OnlyWithMucBSigned.p478Badge.tone, "badge-warn");
    assert.equal(level1OnlyWithMucBSigned.badgeText, "Thiếu P478 cấp 2");
    assert.equal(level1OnlyWithMucBSigned.badgeTone, "badge-warn");
    assert.equal(level1OnlyWithMucBSigned.allSigned, false);
    assert.equal(
      level1OnlyWithMucBSigned.signerSummaryText,
      "Cấp 1: BS Nguyễn Văn A · Cấp 2: VD01207 - Vũ Văn Cường"
    );

    const level1OnlyMissingMucB = computeCoverSheetDisplay({
      checked: true,
      coverSheet: { requiredLevels: 2, level1Signed: true, level2Signed: false, signed: false },
      mucB: { exists: true, signed: false },
    });
    assert.equal(level1OnlyMissingMucB.badgeText, "Thiếu P478 cấp 2 & Mục B");
    assert.equal(level1OnlyMissingMucB.allSigned, false);

    const complete2of2 = computeCoverSheetDisplay({
      checked: true,
      coverSheet: {
        requiredLevels: 2,
        level1Signed: true,
        level2Signed: true,
        signed: true,
        level1SignerName: "BS Nguyễn Văn A",
        level2SignerName: "BS Lê Văn B",
      },
      mucB: { exists: true, signed: true },
    });
    assert.equal(complete2of2.p478Badge.text, "P478: Đã ký (2/2)");
    assert.equal(complete2of2.p478Badge.tone, "badge-ok");
    assert.equal(complete2of2.badgeText, "Đã gán ký");
    assert.equal(complete2of2.badgeTone, "badge-ok");
    assert.equal(complete2of2.buttonText, "Đã gán ký");
    assert.equal(complete2of2.allSigned, true);
    assert.equal(complete2of2.signerSummaryText, "Cấp 1: BS Nguyễn Văn A · Cấp 2: BS Lê Văn B");

    const singleLevel = computeCoverSheetDisplay({
      checked: true,
      coverSheet: {
        requiredLevels: 1,
        level2Skipped: true,
        level1Signed: true,
        level2Signed: false,
        signed: true,
        level1SignerName: "BS Nguyễn Văn A",
      },
      mucB: { exists: false, signed: false },
      directorCode: "VD01207",
      directorName: "Vũ Văn Cường",
    });
    assert.equal(singleLevel.p478Badge.text, "P478: Đã ký");
    assert.equal(singleLevel.allSigned, true);
    assert.equal(singleLevel.signerSummaryText, "BS Nguyễn Văn A");

    // Legacy fallback ({ signed: true } without 2-level fields)
    const legacy = computeCoverSheetDisplay({ checked: true, signed: true });
    assert.equal(legacy.p478Badge.text, "P478: Đã ký");
    assert.equal(legacy.allSigned, true);

    // computeDirectorTwoFormsDisplay states
    const dirUnchecked = computeDirectorTwoFormsDisplay();
    assert.equal(dirUnchecked.statusText, "Thủ trưởng (P036, P060): Chưa kiểm tra");
    assert.equal(dirUnchecked.buttonText, "Gán kí thủ trưởng");
    assert.equal(dirUnchecked.disabled, true);

    const dirNoForms = computeDirectorTwoFormsDisplay({
      checked: true,
      directorTwoForms: { existingCount: 0, assignedCount: 0, readyCount: 0, blockedCount: 0 },
    });
    assert.equal(dirNoForms.statusText, "Thủ trưởng (P036, P060): Chưa có phiếu");
    assert.equal(dirNoForms.statusTone, "badge-muted");
    assert.equal(dirNoForms.disabled, true);

    const dirAllAssigned = computeDirectorTwoFormsDisplay({
      checked: true,
      directorTwoForms: {
        existingCount: 2,
        assignedCount: 2,
        readyCount: 0,
        blockedCount: 0,
        allAssigned: true,
      },
    });
    assert.equal(dirAllAssigned.statusText, "Thủ trưởng (P036, P060): Đã gán (2/2)");
    assert.equal(dirAllAssigned.statusTone, "badge-ok");
    assert.equal(dirAllAssigned.buttonText, "Đã gán kí thủ trưởng");
    assert.equal(dirAllAssigned.allAssigned, true);
    assert.equal(dirAllAssigned.disabled, true);

    const dirBlockedOnly = computeDirectorTwoFormsDisplay({
      checked: true,
      directorTwoForms: {
        existingCount: 2,
        assignedCount: 1,
        readyCount: 0,
        blockedCount: 1,
        allAssigned: false,
      },
    });
    assert.equal(
      dirBlockedOnly.statusText,
      "Thủ trưởng (P036, P060): 1/2 đã gán (1 chờ ký số C1)"
    );
    assert.equal(dirBlockedOnly.statusTone, "badge-warn");
    assert.equal(dirBlockedOnly.buttonText, "Gán kí thủ trưởng");
    assert.equal(dirBlockedOnly.disabled, false);

    const dirReady = computeDirectorTwoFormsDisplay({
      checked: true,
      directorTwoForms: {
        existingCount: 2,
        assignedCount: 0,
        readyCount: 2,
        blockedCount: 0,
        allAssigned: false,
      },
    });
    assert.equal(dirReady.statusText, "Thủ trưởng (P036, P060): 0/2 đã gán");
    assert.equal(dirReady.statusTone, "badge-warn");
    assert.equal(dirReady.disabled, false);

    const dirBusy = computeDirectorTwoFormsDisplay({
      checked: true,
      busy: true,
      directorTwoForms: {
        existingCount: 2,
        assignedCount: 0,
        readyCount: 2,
        blockedCount: 0,
        allAssigned: false,
      },
    });
    assert.equal(dirBusy.buttonText, "Đang gán kí thủ trưởng...");
    assert.equal(dirBusy.disabled, true);

    // Shared module purity audit: zero window, document, or chrome tokens outside comments
    for (const filename of [
      "constants.js",
      "cover-sheet-domain.js",
      "referral-domain.js",
      "ui-helpers.js",
    ]) {
      const source = fs.readFileSync(path.join(SHARED_DIR, filename), "utf8");
      const codeOnly = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      assert.doesNotMatch(
        codeOnly,
        /\b(window|document|chrome(?!-extension:))\b/,
        `Shared module ${filename} must not reference window, document, or chrome`
      );
    }
  });
});
