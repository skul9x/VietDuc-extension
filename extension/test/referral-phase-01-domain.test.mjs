import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  DEFAULT_DOCTOR,
  DISCHARGE_MODES,
  MESSAGE_TYPES,
  REFERRAL_DEFAULT_HOSPITAL_ID,
  REFERRAL_DEFAULTS,
  REFERRAL_FORM_CODE,
  REFERRAL_REPORT_CODE,
  REFERRAL_REPORT_ID,
  REFERRAL_SIGN_PERMISSION_CODE,
  REFERRAL_SIGN_PERMISSION_ID,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import {
  buildClinicalCourseText,
  buildDischargePayload,
  DISCHARGE_ADVICE_TEXT,
  DISCHARGE_FIELD_KEYS,
  DISCHARGE_FIELD_SPECS,
  DISCHARGE_STATUS_TEXT,
  FOLLOWUP_ROOM_TEXT,
  FOLLOWUP_TYPE_TEXT,
  normalizeDischargeMode,
  PATIENT_CONDITION_TEXT,
  REFERRAL_ADVICE_TEXT,
  REFERRAL_DISCHARGE_STATUS_FALLBACKS,
  REFERRAL_DISCHARGE_STATUS_SEARCH_TEXT,
  REFERRAL_DISCHARGE_STATUS_TEXT,
  TREATMENT_RESULT_TEXT,
} from "../src/shared/discharge-domain.js";
import {
  buildCreateReferralPayload,
  buildReferralTrinhKyPayload,
  extractDateOnly,
  extractPatientAddress,
  extractReferralSignStatus,
  formatVietnamDateTimeParts,
  resolveHisTimestampParts,
  resolveReferralSignerFromCatalog,
  selectReferralForm,
} from "../src/shared/referral-domain.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REFERRAL_FIXTURES_DIR = path.resolve(__dirname, "fixtures/referral-582732");

const REFERRAL_FIXTURE_MAP = {
  "Flows/Chuyen-tuyen/20261127_001229_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt": "pre-sign-phieu-in.json",
  "Flows/Gan-ky-Chuyen-tuyen-2/20261127_001415_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt": "pre-sign-phieu-in.json",
  "Flows/Gan-ky-Chuyen-tuyen-2/20261127_001442_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt": "post-sign-phieu-in.json",
  "Flows/Chuyen-tuyen/20261127_001228_POST_api_his_v1_nb-chuyen-vien.txt": "post-chuyen-vien-resp.json",
  "Flows/Gan-ky-Chuyen-tuyen-2/20261127_001415_GET_api_his_v1_dm-nhan-vien-quyen-ky_nhan-vien.txt": "kcv-catalog.json",
  "Flows/Chuyen-tuyen/20261127_001211_GET_api_his_v1_nb-dot-dieu-tri_tong-hop_582732.txt": "tong-hop-582732.json",
  "Flows/Chuyen-tuyen/20261127_001228_GET_api_his_v1_nb-dot-dieu-tri_noi-tru_582732.txt": "noi-tru-582732.json",
  "Flows/Chuyen-tuyen/20261127_001228_GET_api_his_v1_nb-dot-dieu-tri_tong-ket-ra-vien_582732.txt": "tong-ket-ra-vien-582732.json",
};

const REFERRAL_REQUEST_FIXTURE_MAP = {
  "Flows/Chuyen-tuyen/20261127_001228_POST_api_his_v1_nb-chuyen-vien.txt": "post-chuyen-vien-req.json",
  "Flows/Gan-ky-Chuyen-tuyen-2/20261127_001441_POST_api_his_v1_nv-lich-su-ky_trinh-ky.txt": "post-trinh-ky-req.json",
};

function loadFlowResponseJson(relativePath) {
  const fixtureName = REFERRAL_FIXTURE_MAP[relativePath];
  assert.ok(fixtureName, `Unexpected response fixture path: ${relativePath}`);
  return JSON.parse(fs.readFileSync(path.join(REFERRAL_FIXTURES_DIR, fixtureName), "utf8"));
}

function loadFlowRequestJson(relativePath) {
  const fixtureName = REFERRAL_REQUEST_FIXTURE_MAP[relativePath];
  assert.ok(fixtureName, `Unexpected request fixture path: ${relativePath}`);
  return JSON.parse(fs.readFileSync(path.join(REFERRAL_FIXTURES_DIR, fixtureName), "utf8"));
}

describe("Referral Phase 01: Shared Constants & Discharge Mode Templates", () => {
  it("exports required referral constants and preserves existing DEFAULT_DISCHARGE_SETTINGS", () => {
    assert.deepEqual(DISCHARGE_MODES, {
      RA_VIEN: "ra_vien",
      CHUYEN_TUYEN: "chuyen_tuyen",
    });
    assert.equal(REFERRAL_FORM_CODE, "P054");
    assert.equal(REFERRAL_REPORT_CODE, "EMR_BA072");
    assert.equal(REFERRAL_REPORT_ID, 7);
    assert.equal(REFERRAL_SIGN_PERMISSION_CODE, "KCV");
    assert.equal(REFERRAL_SIGN_PERMISSION_ID, 2202);
    assert.equal(REFERRAL_DEFAULT_HOSPITAL_ID, 43);
    assert.deepEqual(REFERRAL_DEFAULTS, {
      loai: 10,
      lyDoChuyenTuyen: 1,
      duDieuKienChuyenTuyen: 1,
      giaTri1Nam: false,
      phuongTienVanChuyen: "Tự túc",
      tinhTrangChuyenVien: "Ổn định",
      dieuTriTai1Id: 43,
    });
    assert.equal(MESSAGE_TYPES.GET_REFERRAL_STATUS, "GET_REFERRAL_STATUS");
    assert.equal(MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL, "CREATE_AND_SIGN_REFERRAL");

    assert.deepEqual(DEFAULT_DISCHARGE_SETTINGS, {
      templateCase: TEMPLATE_CASES.LUNG,
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      departmentHeadCode: DEFAULT_DOCTOR.code,
      departmentHeadName: DEFAULT_DOCTOR.name,
      hospitalDirectorCode: DEFAULT_DOCTOR.code,
      hospitalDirectorName: DEFAULT_DOCTOR.name,
      consultationChairCode: "VD01244",
      consultationChairName: "Đỗ Mạnh Hùng",
      consultationSurgeonCode: "VD01244",
      consultationSurgeonName: "Đỗ Mạnh Hùng",
      consultationSecretaryCode: "",
      consultationSecretaryName: "",
    });
  });

  it("normalizes dischargeMode aliases and keeps ra_vien payload 100% backward compatible", () => {
    assert.equal(normalizeDischargeMode(undefined), "ra_vien");
    assert.equal(normalizeDischargeMode(null), "ra_vien");
    assert.equal(normalizeDischargeMode(""), "ra_vien");
    assert.equal(normalizeDischargeMode("ra_vien"), "ra_vien");
    assert.equal(normalizeDischargeMode("unknown"), "ra_vien");

    for (const alias of ["chuyen_tuyen", "  CHUYEN_TUYEN ", "Chuyển tuyến", "chuyen-tuyen", "referral"]) {
      assert.equal(normalizeDischargeMode(alias), "chuyen_tuyen");
    }

    const surgery = {
      chanDoan: "Xẹp đốt sống T11, T7, T8/ loãng xương",
      tenDichVu: "[VD2.T] Tạo hình thân đốt sống bằng bơm cement sinh học qua cuống",
    };

    const raVienDefault = buildDischargePayload(surgery);
    const raVienExplicit = buildDischargePayload(surgery, { dischargeMode: "ra_vien" });
    assert.equal(raVienDefault.ok, true);
    assert.equal(raVienDefault.dischargeMode, "ra_vien");
    assert.deepEqual(raVienDefault, raVienExplicit);
    assert.equal(raVienDefault.fields.length, 14);

    const byKey = Object.fromEntries(raVienDefault.fields.map((f) => [f.key, f]));
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI].value, DISCHARGE_ADVICE_TEXT);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI].value, DISCHARGE_ADVICE_TEXT);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI].html, `<b>${DISCHARGE_ADVICE_TEXT}</b>`);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN].value, DISCHARGE_STATUS_TEXT);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN].searchQuery, DISCHARGE_STATUS_TEXT);
    assert.equal("fallbackValues" in byKey[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN], false);
  });

  it("builds chuyen_tuyen 13-field discharge payload for Lưng and Cổ, escaping HTML and guarding missing chanDoan", () => {
    const surgery = {
      chanDoan: `Trượt đốt sống <L4L5> & "hẹp"`,
      tenDichVu: "[VD2.T] Cố định cột sống (TLIF)",
    };

    const coPayload = buildDischargePayload(surgery, {
      dischargeMode: "chuyen_tuyen",
      templateCase: TEMPLATE_CASES.CO,
    });
    assert.equal(coPayload.ok, true);
    assert.equal(coPayload.dischargeMode, "chuyen_tuyen");
    assert.equal(coPayload.templateCase, "co");
    assert.equal(coPayload.fields.length, 14);
    assert.equal(
      DISCHARGE_FIELD_SPECS.some((spec) => spec.label.includes("Viện chuyển đến")),
      false
    );

    const byKey = Object.fromEntries(coPayload.fields.map((f) => [f.key, f]));
    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI].value,
      REFERRAL_ADVICE_TEXT
    );
    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI].value,
      REFERRAL_ADVICE_TEXT
    );
    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI].html,
      `<b>${REFERRAL_ADVICE_TEXT}</b>`
    );
    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN].value,
      REFERRAL_DISCHARGE_STATUS_TEXT
    );
    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN].searchQuery,
      REFERRAL_DISCHARGE_STATUS_SEARCH_TEXT
    );
    assert.deepEqual(
      byKey[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN].fallbackValues,
      REFERRAL_DISCHARGE_STATUS_FALLBACKS
    );

    // Remaining 10 fields stay intact
    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY].value,
      buildClinicalCourseText(surgery.chanDoan, TEMPLATE_CASES.CO)
    );
    assert.ok(
      byKey[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY].html.includes(
        "&lt;L4L5&gt; &amp; &quot;hẹp&quot;"
      )
    );
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.PHUONG_PHAP_DIEU_TRI].value, "Cố định cột sống (TLIF)");
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH].value, PATIENT_CONDITION_TEXT);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.KET_QUA_DIEU_TRI].value, TREATMENT_RESULT_TEXT);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM].value, FOLLOWUP_ROOM_TEXT);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.LOAI_HEN_KHAM].value, FOLLOWUP_TYPE_TEXT);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA].matchCode, "VD01207");
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI].matchCode, "VD01207");

    // Lưng variant
    const lungPayload = buildDischargePayload(surgery, {
      dischargeMode: "chuyển tuyến",
      templateCase: TEMPLATE_CASES.LUNG,
    });
    assert.equal(lungPayload.templateCase, "lung");
    assert.ok(
      lungPayload.fields
        .find((f) => f.key === DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY)
        .value.includes("đau cột sống thắt lưng nhiều")
    );

    // Missing chanDoan all-or-nothing guard
    for (const badDiagnosis of [null, undefined, "", "  \n\t "]) {
      const err = buildDischargePayload(
        { chanDoan: badDiagnosis, tenDichVu: "[VD2.T] Test" },
        { dischargeMode: "chuyen_tuyen" }
      );
      assert.equal(err.ok, false);
      assert.equal(err.code, "MISSING_DIAGNOSIS");
      assert.deepEqual(err.fields, []);
    }
  });
});

describe("Referral Phase 01: Asia/Bangkok (+07:00) Date & Timestamp Helpers", () => {
  it("formats midnight 00:xx:xx cleanly with hourCycle h23 (never 24) and converts UTC Z to +07:00", () => {
    const exactMidnightVnMs = Date.UTC(2026, 10, 26, 17, 0, 0); // 2026-11-27 00:00:00+07:00
    assert.deepEqual(formatVietnamDateTimeParts(exactMidnightVnMs), {
      dateOnly: "2026-11-27",
      spaceDateTime: "2026-11-27 00:00:00",
      isoPlus07: "2026-11-27T00:00:00+07:00",
    });

    const zeroNineVnMs = Date.UTC(2026, 10, 26, 17, 9, 57); // 2026-11-27 00:09:57+07:00
    assert.deepEqual(formatVietnamDateTimeParts(new Date(zeroNineVnMs)), {
      dateOnly: "2026-11-27",
      spaceDateTime: "2026-11-27 00:09:57",
      isoPlus07: "2026-11-27T00:09:57+07:00",
    });

    assert.deepEqual(resolveHisTimestampParts("2026-11-26T17:09:57Z"), {
      dateOnly: "2026-11-27",
      spaceDateTime: "2026-11-27 00:09:57",
      isoPlus07: "2026-11-27T00:09:57+07:00",
      usedFallbackNow: false,
    });

    assert.deepEqual(resolveHisTimestampParts("2026-11-26T19:09:57+02:00"), {
      dateOnly: "2026-11-27",
      spaceDateTime: "2026-11-27 00:09:57",
      isoPlus07: "2026-11-27T00:09:57+07:00",
      usedFallbackNow: false,
    });

    assert.throws(() => formatVietnamDateTimeParts(Number.NaN), RangeError);
  });

  it("preserves HIS space-separated and +07:00 strings and falls back cleanly on empty/invalid inputs", () => {
    assert.deepEqual(resolveHisTimestampParts("2026-11-27 00:09:57"), {
      dateOnly: "2026-11-27",
      spaceDateTime: "2026-11-27 00:09:57",
      isoPlus07: "2026-11-27T00:09:57+07:00",
      usedFallbackNow: false,
    });

    assert.deepEqual(resolveHisTimestampParts("2026-11-21T10:20:15.800+07:00"), {
      dateOnly: "2026-11-21",
      spaceDateTime: "2026-11-21 10:20:15",
      isoPlus07: "2026-11-21T10:20:15+07:00",
      usedFallbackNow: false,
    });

    assert.equal(extractDateOnly("2026-11-21"), "2026-11-21");

    const fallbackMs = Date.UTC(2026, 10, 26, 17, 12, 28); // 2026-11-27 00:12:28+07:00
    for (const badInput of [null, undefined, "", "   ", "not-a-date", "2026-02-30 10:00:00", "2026-02-30T10:00:00Z"]) {
      assert.deepEqual(resolveHisTimestampParts(badInput, fallbackMs), {
        dateOnly: "2026-11-27",
        spaceDateTime: "2026-11-27 00:12:28",
        isoPlus07: "2026-11-27T00:12:28+07:00",
        usedFallbackNow: true,
      });
    }
  });
});

describe("Referral Phase 01: Strict P054 Selection & Referral Sign Status", () => {
  it("selects P054 / EMR_BA072 / 7 strictly while ignoring P597 (EMR_BA310) and P607 (EMR_BA346)", () => {
    const chTuyenPhieuIn = loadFlowResponseJson(
      "Flows/Chuyen-tuyen/20261127_001229_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt"
    );

    const formMeta = selectReferralForm(chTuyenPhieuIn);
    assert.ok(formMeta);
    assert.equal(formMeta.baoCaoId, 7);
    assert.equal(formMeta.maBaoCao, "EMR_BA072");
    assert.equal(formMeta.maPhieu, "P054");
    assert.equal(formMeta.soPhieu, "47055");
    assert.equal(formMeta.quyenKyTiepTheoId, 2202);
    assert.equal(formMeta.trangThai, 0);
    assert.equal(formMeta.ten1, "Bệnh viện Đa khoa khu vực Phú Thọ");
    assert.equal(formMeta.thoiGianThucHien, "2026-11-27T00:09:57+07:00");
    assert.deepEqual(formMeta.dsChuKy, []);

    // Decoys only -> must return null
    const decoysOnly = {
      code: 0,
      data: chTuyenPhieuIn.data.filter((item) => item.ma === "P597" || item.ma === "P607"),
    };
    assert.equal(decoysOnly.data.length, 2);
    assert.equal(selectReferralForm(decoysOnly), null);
    assert.equal(selectReferralForm(null), null);

    // Multi-form sorting by thoiGianThucHien descending
    const multiFormPayload = {
      code: 0,
      data: [
        {
          ma: "P054",
          maBaoCao: "EMR_BA072",
          baoCaoId: 7,
          dsSoPhieu: [
            {
              baoCaoId: 7,
              maBaoCao: "EMR_BA072",
              maPhieu: "P054",
              soPhieu: "47001",
              trangThai: 0,
              thoiGianThucHien: "2026-11-26T10:00:00+07:00",
            },
            {
              baoCaoId: 7,
              maBaoCao: "EMR_BA072",
              maPhieu: "P054",
              soPhieu: "47055",
              trangThai: 10,
              thoiGianThucHien: "2026-11-27T00:09:57+07:00",
            },
          ],
        },
      ],
    };
    assert.equal(selectReferralForm(multiFormPayload).soPhieu, "47055");
  });

  it("extracts unsigned vs signed P054 status and matches existing nb-chuyen-vien record", () => {
    const unsignedPhieuIn = loadFlowResponseJson(
      "Flows/Gan-ky-Chuyen-tuyen-2/20261127_001415_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt"
    );
    const signedPhieuIn = loadFlowResponseJson(
      "Flows/Gan-ky-Chuyen-tuyen-2/20261127_001442_GET_api_his_v1_nb-dot-dieu-tri_phieu-in_582732.txt"
    );
    const createdReferral = loadFlowResponseJson(
      "Flows/Chuyen-tuyen/20261127_001228_POST_api_his_v1_nb-chuyen-vien.txt"
    );

    const referralList = { code: 0, data: [createdReferral.data] };

    const unsignedStatus = extractReferralSignStatus({
      formMeta: selectReferralForm(unsignedPhieuIn),
      referralList,
    });
    assert.deepEqual(unsignedStatus, {
      hasExistingReferral: true,
      chuyenVienId: 47055,
      soPhieu: "25733/2026/GCT",
      hospitalName: "Bệnh viện Đa khoa khu vực Phú Thọ",
      signed: false,
      trangThai: 0,
      lichSuKyId: null,
      signerName: null,
      signerId: null,
    });

    const signedStatus = extractReferralSignStatus({
      formMeta: selectReferralForm(signedPhieuIn),
      referralList,
    });
    assert.deepEqual(signedStatus, {
      hasExistingReferral: true,
      chuyenVienId: 47055,
      soPhieu: "25733/2026/GCT",
      hospitalName: "Bệnh viện Đa khoa khu vực Phú Thọ",
      signed: true,
      trangThai: 10,
      lichSuKyId: 3236151,
      signerName: "Vũ Văn Cường",
      signerId: 4584,
    });

    // Empty state + fallback latest record when formMeta.soPhieu is missing
    const emptyStatus = extractReferralSignStatus({
      formMeta: null,
      referralList: [
        { id: 47010, soPhieu: "25700/2026/GCT", vienChuyenDen: { ten: "BV A" } },
        { id: 47055, soPhieu: "25733/2026/GCT", vienChuyenDen: { ten: "BV B" } },
      ],
    });
    assert.equal(emptyStatus.hasExistingReferral, true);
    assert.equal(emptyStatus.chuyenVienId, 47055);
    assert.equal(emptyStatus.soPhieu, "25733/2026/GCT");
    assert.equal(emptyStatus.hospitalName, "BV B");
    assert.equal(emptyStatus.signed, false);
  });
});

describe("Referral Phase 01: KCV (2202) Signer Catalog Resolution", () => {
  it("resolves VD01207 (4584) strictly by exact code, disambiguates VD01772, and rejects BM090", () => {
    const kcvCatalog = loadFlowResponseJson(
      "Flows/Gan-ky-Chuyen-tuyen-2/20261127_001415_GET_api_his_v1_dm-nhan-vien-quyen-ky_nhan-vien.txt"
    );

    // Exact match for VD01207 (also verify case-insensitive trim + default fallback)
    const matched = resolveReferralSignerFromCatalog(kcvCatalog, {
      doctorCode: " vd01207 ",
      doctorName: "Vũ Văn Cường",
    });
    assert.deepEqual(matched, {
      ok: true,
      signer: {
        id: 4584,
        ma: "VD01207",
        ten: "Vũ Văn Cường",
        display: "VD01207 - Vũ Văn Cường",
      },
    });

    const defaultMatched = resolveReferralSignerFromCatalog(kcvCatalog, {});
    assert.equal(defaultMatched.ok, true);
    assert.equal(defaultMatched.signer.id, 4584);

    // Disambiguation against VD01772 (must never match prefix/name collision)
    const disambigCatalog = [
      { id: 9999, ma: "VD01772", ten: "Vũ Văn Cường (B)" },
      { id: 4584, ma: "VD01207", ten: "Vũ Văn Cường" },
    ];
    assert.equal(
      resolveReferralSignerFromCatalog(disambigCatalog, { doctorCode: "VD01772" }).signer.id,
      9999
    );
    assert.equal(
      resolveReferralSignerFromCatalog(disambigCatalog, { doctorCode: "VD01207" }).signer.id,
      4584
    );

    // Unauthorized staff (BM090) -> SIGNER_MISSING_KCV_PERMISSION
    const unauthorized = resolveReferralSignerFromCatalog(kcvCatalog, {
      doctorCode: "BM090",
      doctorName: "Lê Văn Bình",
    });
    assert.equal(unauthorized.ok, false);
    assert.equal(unauthorized.code, "SIGNER_MISSING_KCV_PERMISSION");
    assert.ok(unauthorized.message.includes("BM090"));
    assert.ok(unauthorized.message.includes("KCV"));
  });
});

describe("Referral Phase 01: Address Extraction & Referral / Trinh-Ky Payload Builders", () => {
  it("extracts and normalizes patient diaChi cleanly", () => {
    const tongHop = loadFlowResponseJson(
      "Flows/Chuyen-tuyen/20261127_001211_GET_api_his_v1_nb-dot-dieu-tri_tong-hop_582732.txt"
    );
    const noiTru = loadFlowResponseJson(
      "Flows/Chuyen-tuyen/20261127_001228_GET_api_his_v1_nb-dot-dieu-tri_noi-tru_582732.txt"
    );

    assert.equal(
      extractPatientAddress(tongHop.data),
      "Xã Nguyễn Văn Linh, Tỉnh Hưng Yên, Việt Nam"
    );
    assert.equal(
      extractPatientAddress(noiTru.data),
      "Xã Nguyễn Văn Linh, Tỉnh Hưng Yên, Việt Nam"
    );
    assert.equal(
      extractPatientAddress({ diaChi: "  Số 40\n Tràng Thi,\u00a0Hoàn Kiếm  " }),
      "Số 40 Tràng Thi, Hoàn Kiếm"
    );
    assert.equal(extractPatientAddress({ diaChi: "   \n " }), null);
    assert.equal(extractPatientAddress(null), null);
  });

  it("enforces MISSING_DIAGNOSIS, MISSING_TARGET_HOSPITAL, and INVALID_PATIENT_ID guards", () => {
    const tongKetRaVien = loadFlowResponseJson(
      "Flows/Chuyen-tuyen/20261127_001228_GET_api_his_v1_nb-dot-dieu-tri_tong-ket-ra-vien_582732.txt"
    ).data;
    const noiTru = loadFlowResponseJson(
      "Flows/Chuyen-tuyen/20261127_001228_GET_api_his_v1_nb-dot-dieu-tri_noi-tru_582732.txt"
    ).data;

    assert.equal(
      buildCreateReferralPayload({
        patientId: "abc",
        surgeryData: { chanDoan: "Xẹp đốt sống" },
        tongKetRaVien,
        noiTru,
      }).code,
      "INVALID_PATIENT_ID"
    );

    const missingDiag = buildCreateReferralPayload({
      patientId: "582732",
      surgeryData: { chanDoan: "   " },
      tongKetRaVien,
      noiTru,
    });
    assert.equal(missingDiag.ok, false);
    assert.equal(missingDiag.code, "MISSING_DIAGNOSIS");

    const missingHospital = buildCreateReferralPayload({
      patientId: "582732",
      surgeryData: { chanDoan: "Xẹp đốt sống T11, T7, T8/ loãng xương" },
      tongKetRaVien: { ...tongKetRaVien, vienChuyenDenId: null },
      noiTru: { ...noiTru, vienChuyenDenId: null },
    });
    assert.equal(missingHospital.ok, false);
    assert.equal(missingHospital.code, "MISSING_TARGET_HOSPITAL");
  });

  it("builds POST /nb-chuyen-vien payload matching captured flow schema with tinhTrangChuyenVien Ổn định and fallback clock", () => {
    const tongKetRaVien = loadFlowResponseJson(
      "Flows/Chuyen-tuyen/20261127_001228_GET_api_his_v1_nb-dot-dieu-tri_tong-ket-ra-vien_582732.txt"
    ).data;
    const noiTru = loadFlowResponseJson(
      "Flows/Chuyen-tuyen/20261127_001228_GET_api_his_v1_nb-dot-dieu-tri_noi-tru_582732.txt"
    ).data;
    const capturedRequest = loadFlowRequestJson(
      "Flows/Chuyen-tuyen/20261127_001228_POST_api_his_v1_nb-chuyen-vien.txt"
    );

    const result = buildCreateReferralPayload({
      patientId: "582732",
      surgeryData: { chanDoan: "Xẹp đốt sống T11, T7, T8/ loãng xương" },
      tongKetRaVien,
      noiTru,
      settings: { templateCase: "lung" },
    });

    assert.equal(result.ok, true);
    assert.equal(result.usedFallbackNow, false);
    assert.equal(result.templateCase, "lung");
    assert.equal(result.hospitalName, "Bệnh viện Đa khoa khu vực Phú Thọ");

    // Verify exact key parity with captured POST /nb-chuyen-vien body
    assert.deepEqual(Object.keys(result.payload).sort(), Object.keys(capturedRequest).sort());
    assert.deepEqual(result.payload.dsCdChinhId, capturedRequest.dsCdChinhId);
    assert.deepEqual(result.payload.dsCdKemTheoId, capturedRequest.dsCdKemTheoId);
    assert.equal(result.payload.moTa, capturedRequest.moTa);
    assert.equal(result.payload.nbDotDieuTriId, capturedRequest.nbDotDieuTriId);
    assert.equal(result.payload.vienChuyenDenId, capturedRequest.vienChuyenDenId);
    assert.equal(result.payload.dieuTriTai1Id, 43);
    assert.equal(result.payload.dieuTriTuNgay1, "2026-11-21");
    assert.equal(result.payload.dieuTriDenNgay1, "2026-11-27");
    assert.equal(result.payload.ngheNghiepId, 4213);
    assert.equal(result.payload.noiLamViec, null);
    assert.equal(result.payload.tinhTrangChuyenVien, "Ổn định");
    assert.equal(result.payload.thoiGianChuyenTuyen, "2026-11-27 00:09:57");
    assert.equal(result.payload.thoiGianRaVien, "2026-11-27T00:09:57+07:00");
    assert.equal(result.payload.lyDoChuyenTuyen, 1);
    assert.equal(result.payload.duDieuKienChuyenTuyen, 1);
    assert.equal(result.payload.giaTri1Nam, false);
    assert.equal(result.payload.phuongTienVanChuyen, "Tự túc");
    assert.equal(result.payload.loai, 10);
    assert.equal(
      result.payload.huongDieuTri,
      `<b>${REFERRAL_ADVICE_TEXT}</b>`
    );
    assert.equal(
      result.payload.dauHieuLamSang,
      `<b>${buildClinicalCourseText("Xẹp đốt sống T11, T7, T8/ loãng xương", "lung")}</b>`
    );

    // Optional clinical fields & nguoiUyQuyenId must stay omitted
    for (const omittedKey of [
      "ketQuaXnCls",
      "phuongPhapDaSuDung",
      "kyThuatSuDung",
      "phauThuat",
      "nguoiUyQuyenId",
    ]) {
      assert.equal(omittedKey in result.payload, false);
    }

    // Mutating returned ICD arrays must not mutate input objects
    result.payload.dsCdChinhId.push(99999);
    assert.deepEqual(tongKetRaVien.dsCdChinhId, [15353]);

    // Fallback timestamp when thoiGianRaVien is null, plus HTML escaping for Cổ template
    const fallbackNowMs = Date.UTC(2026, 10, 26, 17, 30, 5); // 2026-11-27 00:30:05+07:00
    const fallbackRes = buildCreateReferralPayload({
      patientId: 582732,
      surgeryData: { chanDoan: `Thoát vị <C5-C6> & chèn ép` },
      tongKetRaVien: { vienChuyenDenId: 1264, thoiGianRaVien: null },
      noiTru: { dsCdChinhId: [15353] },
      settings: { templateCase: "co" },
      nowMs: fallbackNowMs,
    });
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.usedFallbackNow, true);
    assert.equal(fallbackRes.templateCase, "co");
    assert.equal(fallbackRes.payload.dieuTriTuNgay1, "2026-11-27");
    assert.equal(fallbackRes.payload.dieuTriDenNgay1, "2026-11-27");
    assert.equal(fallbackRes.payload.thoiGianChuyenTuyen, "2026-11-27 00:30:05");
    assert.equal(fallbackRes.payload.thoiGianRaVien, "2026-11-27T00:30:05+07:00");
    assert.ok(fallbackRes.payload.dauHieuLamSang.includes("&lt;C5-C6&gt; &amp; chèn ép"));
  });

  it("builds POST /nv-lich-su-ky/trinh-ky payload and throws on invalid IDs", () => {
    const capturedTrinhKy = loadFlowRequestJson(
      "Flows/Gan-ky-Chuyen-tuyen-2/20261127_001441_POST_api_his_v1_nv-lich-su-ky_trinh-ky.txt"
    );

    const payload = buildReferralTrinhKyPayload({
      baoCaoDaInId: 29365502,
      nguoiKyId: 4584,
    });
    assert.deepEqual(payload, capturedTrinhKy);
    assert.deepEqual(
      buildReferralTrinhKyPayload({ baoCaoDaInId: "29365502", nguoiKyId: "4584" }),
      { baoCaoDaInId: 29365502, trinhKyVaiTroId: null, nguoiKyId: 4584 }
    );

    for (const bad of [null, undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, "abc", ""]) {
      assert.throws(() => buildReferralTrinhKyPayload({ baoCaoDaInId: bad, nguoiKyId: 4584 }));
      assert.throws(() => buildReferralTrinhKyPayload({ baoCaoDaInId: 29365502, nguoiKyId: bad }));
    }
  });
});
