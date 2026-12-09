import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  COVER_SHEET_API_PATH,
  COVER_SHEET_EDITOR_QUERY_DEFAULTS,
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_REPORT_CODE,
  COVER_SHEET_REPORT_ID,
  COVER_SHEET_SIGN_LEVEL,
  COVER_SHEET_SIGN_POSITION,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  SURGERY_FORM_CODE,
  SURGERY_REPORT_CODE,
} from "../src/shared/constants.js";
import { decodeJwtPayload, decodeJwtSigner } from "../src/shared/jwt-decoder.js";
import {
  applyConditionalSurgeryDiagnoses,
  buildCoverSheetEditorUrl,
  buildCoverSheetPutPayload,
  buildTrinhKyPayload,
  extractCoverSheetSignStatus,
  flattenCoverSheetDuLieu,
  resolvePrimaryDiagnosisId,
  selectCoverSheetForm,
} from "../src/shared/cover-sheet-domain.js";

function toBase64Url(utf8Text) {
  const bytes = new TextEncoder().encode(utf8Text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createFakeJwt(payloadObj, { withPadding = false } = {}) {
  const header = toBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  let payload = toBase64Url(JSON.stringify(payloadObj));
  if (withPadding) {
    const rem = payload.length % 4;
    if (rem === 2) payload += "==";
    if (rem === 3) payload += "=";
  }
  return `${header}.${payload}.fake-signature`;
}

function createSamplePhieuInPayload({ signed = false, includeP478 = true } = {}) {
  const data = [
    {
      id: 316,
      active: true,
      ma: "P035",
      ten: "Bìa quyển Hồ sơ bệnh án",
      baoCaoId: 331,
      maBaoCao: "EMR_BA254",
      tenBaoCao: "Hồ sơ bệnh án",
      kySo: true,
      apiBaoCao: "api/his/v1/nb-benh-an-to-bia",
      dsSoPhieu: [
        {
          baoCaoId: 331,
          chuKySo: 1,
          maBaoCao: "EMR_BA254",
          maPhieu: "P035",
          soPhieu: "582732",
          trangThai: 0,
        },
      ],
    },
  ];

  if (includeP478) {
    data.push({
      id: 1424,
      active: true,
      ma: "P478",
      ten: "Tờ bìa bệnh án Ngoại khoa [HC]",
      baoCaoId: 1002,
      maBaoCao: "EMR_BA001.1",
      tenBaoCao: "Tờ bìa bệnh án (Ngoại khoa, Phụ khoa, Bỏng, RHM, TMH, Mắt)",
      kySo: true,
      khongIn: false,
      apiBaoCao: "api/his/v1/nb-benh-an-to-bia",
      dsSoPhieu: [
        signed
          ? {
              baoCaoId: 1002,
              chuKySo: 1,
              dsChuKy: [
                {
                  chuKySo: 1,
                  fileSauKy: null,
                  fileTruocKy:
                    "ky/2026-11-26/truoc-ky/29a13d75-8917-491d-a763-e02332a922de/EMR_BA001.1.xml",
                  id: 3235452,
                  nguoiKyId: 11152,
                  quyenKyId: 3,
                  tenNguoiKy: "Lê Văn Bình",
                  trangThai: 10,
                  viTri: 1,
                },
              ],
              lichSuKyId: 3235452,
              maBaoCao: "EMR_BA001.1",
              maPhieu: "P478",
              quyenKyTiepTheoId: 3,
              soCapKy: 2,
              soPhieu: "582732",
              trangThai: 10,
            }
          : {
              baoCaoId: 1002,
              chuKySo: 1,
              maBaoCao: "EMR_BA001.1",
              maPhieu: "P478",
              quyenKyTiepTheoId: 3,
              soCapKy: 2,
              soPhieu: "582732",
              trangThai: 0,
            },
      ],
    });
  }

  return { code: 0, data };
}

function createSampleCoverSheetData(overrides = {}) {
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
    cdKhoaKhamBenhId: 15353,
    cdKhoaKhamBenh: {
      id: 15353,
      ma: "S06.00",
      ten: "Chấn động não, không có vết thương nội sọ hở",
    },
    dsCdVaoVienId: [15353],
    benhAn: {
      id: 582732,
      maCdChinh: "S06.00",
      dsCdChinhId: [15353],
      dsCdChinh: [{ id: 15353, ma: "S06.00" }],
    },
    dsCdChinh: [{ id: 15353, ma: "S06.00" }],
    dsCdKemTheo: [{ id: 15442, ma: "V13.9" }],
    khoaDieuTri: [
      { maKhoa: "B015", stt: 2 },
      { maKhoa: "B021", stt: 3 },
    ],
    khoaNhapVien: {
      maKhoa: "B082",
      stt: 1,
      vietTatKhoa: "KCC",
    },
    cdTuVong: null,
    lichSuKy: null,
    ...overrides,
  };
}

describe("Cover Sheet Phase 01: Shared Constants", () => {
  it("exports cover-sheet constants and message types without altering existing exports", () => {
    assert.equal(COVER_SHEET_FORM_CODE, "P478");
    assert.equal(COVER_SHEET_REPORT_CODE, "EMR_BA001.1");
    assert.equal(COVER_SHEET_REPORT_ID, 1002);
    assert.equal(COVER_SHEET_API_PATH, "api/his/v1/nb-benh-an-to-bia");
    assert.equal(COVER_SHEET_SIGN_LEVEL, 1);
    assert.equal(COVER_SHEET_SIGN_POSITION, 1);
    assert.deepEqual(COVER_SHEET_EDITOR_QUERY_DEFAULTS, {
      maManHinh: "006",
      maViTri: "00601",
      chiDinhTuLoaiDichVu: "201",
      kySo: "true",
      khongIn: "false",
    });

    assert.equal(HIS_WEB_ORIGIN, "http://10.212.1.100:2320");
    assert.equal(HIS_API_ORIGIN, "http://10.212.1.100:2301");
    assert.equal(SURGERY_FORM_CODE, "P114");
    assert.equal(SURGERY_REPORT_CODE, "phieu_phau_thuat");
    assert.equal(MESSAGE_TYPES.GET_LATEST_SURGERY, "GET_LATEST_SURGERY");
    assert.equal(MESSAGE_TYPES.GET_AUTH_STATUS, "GET_AUTH_STATUS");
    assert.equal(MESSAGE_TYPES.GET_STAFF_DIRECTORY, "GET_STAFF_DIRECTORY");
    assert.equal(MESSAGE_TYPES.AUTOFILL_DISCHARGE, "AUTOFILL_DISCHARGE");
    assert.equal(MESSAGE_TYPES.GET_COVER_SHEET_STATUS, "GET_COVER_SHEET_STATUS");
    assert.equal(MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER, "ASSIGN_COVER_SHEET_SIGNER");
  });
});

describe("Cover Sheet Phase 01: UTF-8 Base64URL JWT Signer Decoder", () => {
  it("decodes Vietnamese UTF-8 names, strips Bearer prefix, and supports padded & unpadded Base64URL", () => {
    const claims = {
      nhanVienId: 11152,
      user_name: "BM090",
      full_name: "Lê Văn Bình",
      exp: 1795708060,
    };

    const unpaddedJwt = createFakeJwt(claims, { withPadding: false });
    const paddedJwt = createFakeJwt(
      { ...claims, full_name: "Nguyễn Thị Ánh Tuyết", nhanVienId: "11152" },
      { withPadding: true }
    );

    const decodedUnpadded = decodeJwtSigner(`Bearer ${unpaddedJwt}`, {
      nowMs: 1795700000 * 1000,
    });
    assert.equal(decodedUnpadded.ok, true);
    assert.deepEqual(decodedUnpadded.signer, {
      nhanVienId: 11152,
      userName: "BM090",
      fullName: "Lê Văn Bình",
      exp: 1795708060,
      isExpired: false,
      displayLabel: "BM090 - Lê Văn Bình",
    });

    const decodedPadded = decodeJwtSigner(`  bearer   ${paddedJwt}  `, {
      nowMs: 1795700000 * 1000,
    });
    assert.equal(decodedPadded.ok, true);
    assert.equal(decodedPadded.signer.nhanVienId, 11152);
    assert.equal(decodedPadded.signer.fullName, "Nguyễn Thị Ánh Tuyết");
    assert.equal(decodedPadded.signer.displayLabel, "BM090 - Nguyễn Thị Ánh Tuyết");
  });

  it("evaluates exp against nowMs and clockSkewMs and handles missing optional claims", () => {
    const jwt = createFakeJwt({
      nhanVienId: 9001,
      full_name: "Đỗ Đức Thắng",
      exp: 1700000000,
    });

    assert.equal(decodeJwtSigner(jwt, { nowMs: 1700000000 * 1000 - 1 }).signer.isExpired, false);
    assert.equal(decodeJwtSigner(jwt, { nowMs: 1700000000 * 1000 }).signer.isExpired, true);
    assert.equal(
      decodeJwtSigner(jwt, { nowMs: 1700000000 * 1000 - 5000, clockSkewMs: 5000 }).signer
        .isExpired,
      true
    );

    const noExpJwt = createFakeJwt({ nhanVienId: 9002, user_name: "BS01" });
    const noExpResult = decodeJwtSigner(noExpJwt);
    assert.equal(noExpResult.ok, true);
    assert.equal(noExpResult.signer.exp, null);
    assert.equal(noExpResult.signer.isExpired, false);
    assert.equal(noExpResult.signer.displayLabel, "BS01");
  });

  it("returns structured errors for malformed JWTs and missing/invalid nhanVienId", () => {
    const malformedInputs = [
      null,
      undefined,
      12345,
      "",
      "   ",
      "Bearer   ",
      "onlyonepart",
      "two.parts",
      "four.dot.separated.parts",
      ".payload.sig",
      "header..sig",
      "header.a.sig", // length % 4 === 1
      "header.bad$char!.sig",
      "header.bad space.sig",
      `header.${toBase64Url("not-json")}.sig`,
      `header.${toBase64Url("[1,2,3]")}.sig`,
      "header.____.sig", // invalid UTF-8 sequence (0xff, 0xff, 0xff)
    ];

    for (const input of malformedInputs) {
      const result = decodeJwtSigner(input);
      assert.equal(result.ok, false, `Expected failure for input: ${String(input)}`);
      assert.equal(result.code, "MALFORMED_JWT");
      assert.ok(typeof result.message === "string" && result.message.length > 0);
    }

    const payloadCheck = decodeJwtPayload(createFakeJwt({ user_name: "BM090" }));
    assert.equal(payloadCheck.ok, true);
    assert.equal(payloadCheck.payload.user_name, "BM090");

    for (const badStaffId of [undefined, null, 0, -10, 12.5, "", "abc", "0"]) {
      const jwt = createFakeJwt({ nhanVienId: badStaffId, user_name: "BM090" });
      const result = decodeJwtSigner(jwt);
      assert.equal(result.ok, false);
      assert.equal(result.code, "MISSING_STAFF_ID");
    }
  });
});

describe("Cover Sheet Phase 01: Form Selection & Editor URL Builder", () => {
  it("selects P478 (EMR_BA001.1 / 1002) and rejects P035 (EMR_BA254 / 331)", () => {
    const withoutP478 = createSamplePhieuInPayload({ includeP478: false });
    assert.equal(selectCoverSheetForm(withoutP478), null);

    const withP478 = createSamplePhieuInPayload({ signed: true, includeP478: true });
    const selected = selectCoverSheetForm(withP478);
    assert.ok(selected);
    assert.equal(selected.baoCaoId, 1002);
    assert.equal(selected.maBaoCao, "EMR_BA001.1");
    assert.equal(selected.maPhieu, "P478");
    assert.equal(selected.apiBaoCao, "api/his/v1/nb-benh-an-to-bia");
    assert.equal(selected.kySo, true);
    assert.equal(selected.khongIn, false);
    assert.equal(selected.soPhieu, "582732");
    assert.equal(selected.soCapKy, 2);
    assert.equal(selected.trangThai, 10);
    assert.equal(selected.lichSuKyId, 3235452);
    assert.equal(selected.quyenKyTiepTheoId, 3);
    assert.equal(selected.dsChuKy.length, 1);
  });

  it("handles missing/empty phieu-in data and builds exact HIS Editor URL", () => {
    assert.equal(selectCoverSheetForm(null), null);
    assert.equal(selectCoverSheetForm({}), null);
    assert.equal(selectCoverSheetForm({ data: [] }), null);

    const emptyDsSoPhieu = selectCoverSheetForm({
      data: [{ baoCaoId: 1002, dsSoPhieu: [] }],
    });
    assert.ok(emptyDsSoPhieu);
    assert.equal(emptyDsSoPhieu.baoCaoId, 1002);
    assert.equal(emptyDsSoPhieu.maPhieu, "P478");
    assert.deepEqual(emptyDsSoPhieu.dsChuKy, []);

    const selected = selectCoverSheetForm(createSamplePhieuInPayload({ signed: false }));
    const editorUrl = buildCoverSheetEditorUrl("582732", selected);
    assert.equal(
      editorUrl,
      "http://10.212.1.100:2320/editor/bao-cao/EMR_BA001.1/582732?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P478&nbDotDieuTriId=582732&baoCaoId=1002&khongIn=false"
    );

    assert.equal(
      buildCoverSheetEditorUrl(582732),
      "http://10.212.1.100:2320/editor/bao-cao/EMR_BA001.1/582732?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P478&nbDotDieuTriId=582732&baoCaoId=1002&khongIn=false"
    );
    assert.throws(() => buildCoverSheetEditorUrl(""), /patientId/);
  });
});

describe("Cover Sheet Phase 01: 2-Layer Idempotent Signing Status Extraction", () => {
  it("reports unsigned when trangThai === 0 and lichSuKy === null", () => {
    const formMeta = selectCoverSheetForm(createSamplePhieuInPayload({ signed: false }));
    const coverSheetData = createSampleCoverSheetData({ lichSuKy: null });
    const status = extractCoverSheetSignStatus({ formMeta, coverSheetData });

    assert.deepEqual(status, {
      signed: false,
      level1Signed: false,
      level2Signed: false,
      requiredLevels: 2,
      signedLevelsCount: 0,
      level2Skipped: false,
      level1SignerName: null,
      level1SignerId: null,
      level2SignerName: null,
      level2SignerId: null,
      quyenKyTiepTheoId: 3,
      trangThai: 0,
      lichSuKyId: null,
      signerName: null,
      signerId: null,
      fileTruocKy: null,
      fileSauKy: null,
    });
  });

  it("reports signed across trangThai >= 10, lichSuKyId, Level-1 dsChuKy, and coverSheetData.lichSuKy", () => {
    const signedFormMeta = { ...selectCoverSheetForm(createSamplePhieuInPayload({ signed: true })), soCapKy: 1 };
    const fromForm = extractCoverSheetSignStatus({ formMeta: signedFormMeta });
    assert.equal(fromForm.signed, true);
    assert.equal(fromForm.trangThai, 10);
    assert.equal(fromForm.lichSuKyId, 3235452);
    assert.equal(fromForm.signerName, "Lê Văn Bình");
    assert.equal(fromForm.signerId, 11152);
    assert.equal(
      fromForm.fileTruocKy,
      "ky/2026-11-26/truoc-ky/29a13d75-8917-491d-a763-e02332a922de/EMR_BA001.1.xml"
    );
    assert.equal(fromForm.fileSauKy, null);

    const byTrangThaiOnly = extractCoverSheetSignStatus({ formMeta: { trangThai: 10, soCapKy: 1 } });
    assert.equal(byTrangThaiOnly.signed, true);

    const byLichSuKyIdOnly = extractCoverSheetSignStatus({
      formMeta: { trangThai: 0, lichSuKyId: 999, soCapKy: 1 },
    });
    assert.equal(byLichSuKyIdOnly.signed, true);

    const byNestedLevel1 = extractCoverSheetSignStatus({
      formMeta: {
        trangThai: 0,
        soCapKy: 1,
        dsChuKy: [
          {
            id: { chuKySo: 1, id: 777, viTri: 1 },
            nguoiKyId: 11152,
            tenNguoiKy: "Lê Văn Bình",
            fileSauKy: "ky/da-ky/EMR_BA001.1.xml",
          },
        ],
      },
    });
    assert.equal(byNestedLevel1.signed, true);
    assert.equal(byNestedLevel1.lichSuKyId, 777);
    assert.equal(byNestedLevel1.fileSauKy, "ky/da-ky/EMR_BA001.1.xml");

    const byCoverSheetLichSuKy = extractCoverSheetSignStatus({
      formMeta: { trangThai: 0, lichSuKyId: null, soCapKy: 1, dsChuKy: [] },
      coverSheetData: createSampleCoverSheetData({
        lichSuKy: {
          id: 3235452,
          duongDan: "ky/truoc-ky/EMR_BA001.1.xml",
          dsNguoiTrinhKyId: [11152],
          dsChuKy: [
            {
              chuKySo: 1,
              id: 3235452,
              nguoiKyId: 11152,
              tenNguoiKy: "Lê Văn Bình",
              fileTruocKy: "ky/truoc-ky/EMR_BA001.1.xml",
              fileSauKy: null,
              trangThai: 10,
            },
          ],
        },
      }),
    });
    assert.equal(byCoverSheetLichSuKy.signed, true);
    assert.equal(byCoverSheetLichSuKy.lichSuKyId, 3235452);
    assert.equal(byCoverSheetLichSuKy.signerName, "Lê Văn Bình");
  });
});

describe("Cover Sheet Phase 01: Conditional ICD Fill & PUT Payload Builder", () => {
  it("resolves primary diagnosis ID in strict fallback order", () => {
    assert.equal(resolvePrimaryDiagnosisId(createSampleCoverSheetData()), 15353);
    assert.equal(
      resolvePrimaryDiagnosisId(
        createSampleCoverSheetData({
          cdVaoDieuTriId: null,
          cdKhoaKhamBenhId: 20002,
          dsCdVaoVienId: [30003],
        })
      ),
      20002
    );
    assert.equal(
      resolvePrimaryDiagnosisId(
        createSampleCoverSheetData({
          cdVaoDieuTriId: null,
          cdKhoaKhamBenhId: null,
          dsCdVaoVienId: [30003],
          benhAn: { dsCdChinhId: [40004] },
        })
      ),
      30003
    );
    assert.equal(
      resolvePrimaryDiagnosisId(
        createSampleCoverSheetData({
          cdVaoDieuTriId: null,
          cdKhoaKhamBenhId: null,
          dsCdVaoVienId: [],
          benhAn: { dsCdChinhId: [40004] },
          dsCdChinh: [{ id: 50005 }],
        })
      ),
      40004
    );
    assert.equal(
      resolvePrimaryDiagnosisId(
        createSampleCoverSheetData({
          cdVaoDieuTriId: null,
          cdKhoaKhamBenhId: null,
          dsCdVaoVienId: null,
          benhAn: { dsCdChinhId: [] },
          dsCdChinh: [{ id: 50005 }],
        })
      ),
      50005
    );
    assert.equal(
      resolvePrimaryDiagnosisId(
        createSampleCoverSheetData({
          cdVaoDieuTriId: null,
          cdKhoaKhamBenhId: null,
          dsCdVaoVienId: null,
          benhAn: null,
          dsCdChinh: [],
        })
      ),
      null
    );
  });

  it("applies conditional pre/post-op ICD fills without mutating input and builds valid PUT payload", () => {
    const formMeta = selectCoverSheetForm(createSamplePhieuInPayload({ signed: false }));

    // Case 1: Both empty -> filled from fallback and coerced to string in PUT payload
    const bothEmptyInput = createSampleCoverSheetData();
    const putBothEmpty = buildCoverSheetPutPayload({
      coverSheetData: bothEmptyInput,
      patientId: "582732",
      formMeta,
    });
    assert.equal(bothEmptyInput.id, 582732);
    assert.equal(bothEmptyInput.cdTruocPhauThuatId, null);
    assert.equal(bothEmptyInput.cdSauPhauThuatId, null);
    assert.equal(putBothEmpty.filledPreOp, true);
    assert.equal(putBothEmpty.filledPostOp, true);
    assert.equal(putBothEmpty.primaryDiagnosisId, 15353);
    assert.equal("id" in putBothEmpty.payload, false);
    assert.equal(putBothEmpty.payload.cdTruocPhauThuatId, "15353");
    assert.equal(putBothEmpty.payload.cdSauPhauThuatId, "15353");
    assert.equal(putBothEmpty.payload.baoCaoId, "1002");
    assert.equal(putBothEmpty.payload.nbDotDieuTriId, "582732");
    assert.deepEqual(putBothEmpty.payload.duLieu1, { thanhTien: null });
    assert.equal(putBothEmpty.payload.maManHinh, "006");
    assert.equal(putBothEmpty.payload.maViTri, "00601");
    assert.equal(putBothEmpty.payload.chiDinhTuLoaiDichVu, "201");
    assert.equal(putBothEmpty.payload.kySo, "true");
    assert.equal(putBothEmpty.payload.maPhieuKy, "P478");
    assert.equal(putBothEmpty.payload.khongIn, "false");

    // Case 2: Only one populated -> preserves populated one, fills empty one
    const preOnlyInput = createSampleCoverSheetData({
      cdTruocPhauThuatId: 7777,
      cdSauPhauThuatId: "   ",
    });
    const putPreOnly = buildCoverSheetPutPayload({
      coverSheetData: preOnlyInput,
      patientId: 582732,
      formMeta,
    });
    assert.equal(putPreOnly.filledPreOp, false);
    assert.equal(putPreOnly.filledPostOp, true);
    assert.equal(putPreOnly.payload.cdTruocPhauThuatId, 7777);
    assert.equal(putPreOnly.payload.cdSauPhauThuatId, "15353");

    // Case 3: Both populated -> preserves both
    const bothFilledInput = createSampleCoverSheetData({
      cdTruocPhauThuatId: 8888,
      cdSauPhauThuatId: "9999",
    });
    const putBothFilled = buildCoverSheetPutPayload({
      coverSheetData: bothFilledInput,
      patientId: "582732",
      formMeta,
    });
    assert.equal(putBothFilled.filledPreOp, false);
    assert.equal(putBothFilled.filledPostOp, false);
    assert.equal(putBothFilled.payload.cdTruocPhauThuatId, 8888);
    assert.equal(putBothFilled.payload.cdSauPhauThuatId, "9999");

    // Case 4: No primary ICD available -> leaves empty fields null
    const noPrimaryInput = createSampleCoverSheetData({
      cdVaoDieuTriId: null,
      cdKhoaKhamBenhId: null,
      dsCdVaoVienId: [],
      benhAn: { dsCdChinhId: [] },
      dsCdChinh: [],
      cdTruocPhauThuatId: "",
      cdSauPhauThuatId: undefined,
    });
    const condNoPrimary = applyConditionalSurgeryDiagnoses(noPrimaryInput);
    assert.equal(condNoPrimary.primaryDiagnosisId, null);
    assert.equal(condNoPrimary.filledPreOp, false);
    assert.equal(condNoPrimary.filledPostOp, false);
    assert.equal(condNoPrimary.data.cdTruocPhauThuatId, null);
    assert.equal(condNoPrimary.data.cdSauPhauThuatId, null);
  });
});

describe("Cover Sheet Phase 01: duLieu Flattening & trinh-ky Payload Builder", () => {
  it("flattens 1-level nested plain objects, preserves arrays, sets defaults, and builds trinh-ky envelope", () => {
    const savedCoverSheetData = createSampleCoverSheetData({
      cdTruocPhauThuatId: 15353,
      cdTruocPhauThuat: { id: 15353, ma: "S06.00", ten: "Chấn động não" },
      cdSauPhauThuatId: 15353,
      cdSauPhauThuat: { id: 15353, ma: "S06.00", ten: "Chấn động não" },
    });
    const formMeta = selectCoverSheetForm(createSamplePhieuInPayload({ signed: false }));

    const trinhKy = buildTrinhKyPayload({
      savedCoverSheetData,
      patientId: "582732",
      formMeta,
      nguoiKyId: 11152,
      uuidGenerator: () => "3c2c7f8a-25fb-1abe-5e6d-5368a6cd61cf",
    });

    assert.equal(trinhKy.baoCaoId, 1002);
    assert.equal(trinhKy.soPhieu, "582732");
    assert.equal(trinhKy.nbDotDieuTriId, "582732");
    assert.equal(trinhKy.khoaChiDinhId, null);
    assert.equal(trinhKy.khoaThucHienId, null);
    assert.equal(trinhKy.chuKySo, 1);
    assert.equal(trinhKy.viTri, 1);
    assert.equal(trinhKy.nguoiKyId, 11152);

    const { duLieu } = trinhKy;
    assert.equal(duLieu.benhAn_id, 582732);
    assert.equal(duLieu.benhAn_maCdChinh, "S06.00");
    assert.deepEqual(duLieu.benhAn_dsCdChinhId, [15353]);
    assert.equal(duLieu.cdKhoaKhamBenh_id, 15353);
    assert.equal(duLieu.cdKhoaKhamBenh_ma, "S06.00");
    assert.equal(duLieu.cdTruocPhauThuat_id, 15353);
    assert.equal(duLieu.cdSauPhauThuat_id, 15353);
    assert.equal(duLieu.cdVaoDieuTri_id, 15353);
    assert.equal(duLieu.khoaNhapVien_maKhoa, "B082");
    assert.equal(duLieu.khoaNhapVien_vietTatKhoa, "KCC");

    // Arrays must remain untouched and never flattened into khoaDieuTri_0 etc.
    assert.equal(Array.isArray(duLieu.khoaDieuTri), true);
    assert.equal(Array.isArray(duLieu.dsCdChinh), true);
    assert.equal(Array.isArray(duLieu.dsCdKemTheo), true);
    assert.equal("khoaDieuTri_0" in duLieu, false);
    assert.equal("dsCdChinh_0" in duLieu, false);

    // Explicit defaults & uniqKey
    assert.deepEqual(duLieu.cdTuVong, {});
    assert.deepEqual(duLieu.duLieu1, { thanhTien: null });
    assert.equal(duLieu.uniqKey, "3c2c7f8a-25fb-1abe-5e6d-5368a6cd61cf");

    // Input must remain unmutated
    assert.equal("uniqKey" in savedCoverSheetData, false);
    assert.equal("benhAn_id" in savedCoverSheetData, false);

    // Default crypto.randomUUID() fallback works when uuidGenerator is omitted
    const flattenedDefault = flattenCoverSheetDuLieu(savedCoverSheetData);
    assert.match(flattenedDefault.uniqKey, /^[0-9a-f-]{36}$/i);
  });

  it("throws explicit errors on missing/invalid nguoiKyId or patientId", () => {
    const savedCoverSheetData = createSampleCoverSheetData();
    for (const badId of [null, undefined, 0, -5, Number.NaN, "", "abc"]) {
      assert.throws(
        () =>
          buildTrinhKyPayload({
            savedCoverSheetData,
            patientId: "582732",
            nguoiKyId: badId,
          }),
        /nguoiKyId/
      );
    }

    assert.throws(
      () =>
        buildTrinhKyPayload({
          savedCoverSheetData,
          patientId: "",
          nguoiKyId: 11152,
        }),
      /patientId/
    );
  });
});
