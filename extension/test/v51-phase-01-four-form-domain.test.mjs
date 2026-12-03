import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  APPOINTMENT_FORM_CODE,
  APPOINTMENT_REPORT_CODE,
  APPOINTMENT_REPORT_ID,
  DISCHARGE_CERT_FORM_CODE,
  DISCHARGE_CERT_REPORT_CODE,
  DISCHARGE_CERT_REPORT_ID,
  FOUR_FORM_PHIEU_IN_QUERY,
  LOGIN_SIGN_PERMISSION_ID,
  MESSAGE_TYPES,
  REFERRAL_FORM_CODE,
  REFERRAL_FOUR_FORM_SPECS,
  REFERRAL_REPORT_CODE,
  REFERRAL_REPORT_ID,
  REFERRAL_SIGN_PERMISSION_ID,
  SURGERY_CERT_FORM_CODE,
  SURGERY_CERT_REPORT_CODE,
  SURGERY_CERT_REPORT_ID,
} from "../src/shared/constants.js";
import {
  computeReferralFourFormsDisplay,
  extractFourFormStatuses,
  extractPrintReportId,
  isFormEntrySigned,
  resolveLoggedInSignerFromPermissionCatalog,
  selectFourReferralForms,
} from "../src/shared/referral-domain.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

function deepFreeze(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  for (const key of Reflect.ownKeys(value)) {
    deepFreeze(value[key]);
  }
  return Object.freeze(value);
}

function makeSignedDetails({
  id = 3391469,
  nguoiKyId = 4586,
  tenNguoiKy = "Bùi Hải Nam",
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

function makePhieuIn({
  p036Entries = [
    {
      baoCaoId: 128,
      maBaoCao: "EMR_BA070",
      maPhieu: "P036",
      soPhieu: "587722",
      soCapKy: 2,
      trangThai: 0,
      lichSuKyId: null,
      dsChuKy: [],
      thoiGianThucHien: null,
    },
  ],
  p060Entries = [
    {
      baoCaoId: 130,
      maBaoCao: "giay_chung_nhan_phau_thuat",
      maPhieu: "P060",
      soPhieu: "20119758",
      soCapKy: 2,
      trangThai: 0,
      lichSuKyId: null,
      dsChuKy: [],
      ten1: "08052165.1",
      ten2: "[VD2]Kết hợp xương nẹp vít cột sống cổ lối sau",
      thoiGianThucHien: "2026-11-27T07:11:34+07:00",
    },
  ],
  p1324Entries = [
    {
      baoCaoId: 53,
      maBaoCao: "EMR_BA125",
      maPhieu: "P1324",
      soPhieu: "587722",
      soCapKy: 1,
      trangThai: 0,
      lichSuKyId: null,
      dsChuKy: [],
      thoiGianThucHien: null,
    },
  ],
  p054Entries = [
    {
      baoCaoId: 7,
      maBaoCao: "EMR_BA072",
      maPhieu: "P054",
      soPhieu: "47780",
      soCapKy: 1,
      trangThai: 0,
      lichSuKyId: null,
      dsChuKy: [],
      ten1: "Bệnh viện Đa khoa Vĩnh Phúc",
      thoiGianThucHien: "2026-12-03T11:00:00+07:00",
    },
  ],
  includeDecoys = true,
  omitForms = [],
} = {}) {
  const omitted = new Set(omitForms);
  const data = [];

  if (!omitted.has("P054")) {
    data.push({
      id: 7,
      ma: "P054",
      baoCaoId: 7,
      maBaoCao: "EMR_BA072",
      dsSoPhieu: p054Entries,
    });
  }
  if (!omitted.has("P036")) {
    data.push({
      id: 128,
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
  if (includeDecoys) {
    data.push(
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
            trangThai: 0,
            lichSuKyId: null,
            dsChuKy: [],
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
            dsChuKy: makeSignedDetails({ id: 888111 }),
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
            dsChuKy: makeSignedDetails({ id: 888222 }),
          },
        ],
      }
    );
  }

  return { code: 0, data };
}

describe("v5.1 Phase 01: 4-Form Constants, Pure Domain Selectors & Shared View-Model", () => {
  it("1. exports frozen REFERRAL_FOUR_FORM_SPECS in strict order and 4-form constants", () => {
    assert.equal(FOUR_FORM_PHIEU_IN_QUERY, "maManHinh=001&maViTri=00101");
    assert.equal(LOGIN_SIGN_PERMISSION_ID, 3);

    assert.equal(DISCHARGE_CERT_FORM_CODE, "P036");
    assert.equal(DISCHARGE_CERT_REPORT_CODE, "EMR_BA070");
    assert.equal(DISCHARGE_CERT_REPORT_ID, 128);

    assert.equal(SURGERY_CERT_FORM_CODE, "P060");
    assert.equal(SURGERY_CERT_REPORT_CODE, "giay_chung_nhan_phau_thuat");
    assert.equal(SURGERY_CERT_REPORT_ID, 130);

    assert.equal(APPOINTMENT_FORM_CODE, "P1324");
    assert.equal(APPOINTMENT_REPORT_CODE, "EMR_BA125");
    assert.equal(APPOINTMENT_REPORT_ID, 53);

    assert.equal(REFERRAL_FORM_CODE, "P054");
    assert.equal(REFERRAL_REPORT_CODE, "EMR_BA072");
    assert.equal(REFERRAL_REPORT_ID, 7);
    assert.equal(REFERRAL_SIGN_PERMISSION_ID, 2202);

    assert.equal(MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS, "SIGN_REFERRAL_FOUR_FORMS");
    assert.equal(MESSAGE_TYPES.GET_REFERRAL_STATUS, "GET_REFERRAL_STATUS");
    assert.equal(MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL, "CREATE_AND_SIGN_REFERRAL");

    assert.equal(Object.isFrozen(REFERRAL_FOUR_FORM_SPECS), true);
    assert.deepEqual(
      REFERRAL_FOUR_FORM_SPECS.map((s) => s.key),
      ["P036", "P060", "P1324", "P054"]
    );

    assert.deepEqual(REFERRAL_FOUR_FORM_SPECS, [
      {
        key: "P036",
        formCode: "P036",
        reportCode: "EMR_BA070",
        reportId: 128,
        label: "Giấy ra viện",
        shortLabel: "P036",
        signerGroup: "jwt",
        permissionId: 3,
        multiItem: false,
        responseShape: "object",
        required: false,
      },
      {
        key: "P060",
        formCode: "P060",
        reportCode: "giay_chung_nhan_phau_thuat",
        reportId: 130,
        label: "Giấy chứng nhận PT",
        shortLabel: "P060",
        signerGroup: "jwt",
        permissionId: 3,
        multiItem: true,
        responseShape: "array",
        required: false,
      },
      {
        key: "P1324",
        formCode: "P1324",
        reportCode: "EMR_BA125",
        reportId: 53,
        label: "Giấy hẹn khám",
        shortLabel: "P1324",
        signerGroup: "jwt",
        permissionId: 3,
        multiItem: false,
        responseShape: "object",
        required: false,
      },
      {
        key: "P054",
        formCode: "P054",
        reportCode: "EMR_BA072",
        reportId: 7,
        label: "Giấy chuyển tuyến",
        shortLabel: "P054",
        signerGroup: "director_kcv",
        permissionId: 2202,
        multiItem: false,
        responseShape: "object",
        required: true,
      },
    ]);

    for (const spec of REFERRAL_FOUR_FORM_SPECS) {
      assert.equal(Object.isFrozen(spec), true);
      assert.throws(() => {
        spec.label = "Mutated";
      }, TypeError);
    }
    assert.throws(() => {
      REFERRAL_FOUR_FORM_SPECS.push({});
    }, TypeError);
  });

  it("2. selectFourReferralForms matches 4 forms, rejects P065/P597/P607 decoys, and preserves multi-item P060", () => {
    const payload = deepFreeze(
      makePhieuIn({
        p060Entries: [
          {
            baoCaoId: 130,
            maBaoCao: "giay_chung_nhan_phau_thuat",
            maPhieu: "P060",
            soPhieu: "20119758",
            soCapKy: 2,
            trangThai: 10,
            lichSuKyId: 3391469,
            dsChuKy: makeSignedDetails(),
            thoiGianThucHien: "2026-11-27T07:11:34+07:00",
          },
          {
            baoCaoId: 130,
            maBaoCao: "giay_chung_nhan_phau_thuat",
            maPhieu: "P060",
            soPhieu: "20119999",
            soCapKy: 2,
            trangThai: 0,
            lichSuKyId: null,
            dsChuKy: [],
            thoiGianThucHien: "2026-11-28T09:00:00+07:00",
          },
        ],
      })
    );

    const selected = selectFourReferralForms(payload);
    assert.deepEqual(Object.keys(selected), ["P036", "P060", "P1324", "P054"]);
    assert.equal(selected.P036.entries.length, 1);
    assert.equal(selected.P060.entries.length, 2);
    assert.deepEqual(
      selected.P060.entries.map((e) => e.soPhieu),
      ["20119758", "20119999"]
    );
    assert.equal(selected.P1324.entries.length, 1);
    assert.equal(selected.P054.entries.length, 1);

    const allEntryCodes = Object.values(selected).flatMap((form) =>
      form.entries.map((entry) => entry.maPhieu)
    );
    assert.equal(allEntryCodes.includes("P065"), false);
    assert.equal(allEntryCodes.includes("P597"), false);
    assert.equal(allEntryCodes.includes("P607"), false);

    selected.P060.entries[0].soPhieu = "MUTATED";
    assert.equal(payload.data[2].dsSoPhieu[0].soPhieu, "20119758");

    const invalidCases = [null, undefined, [], "string", {}, { data: "invalid" }];
    for (const bad of invalidCases) {
      assert.deepEqual(selectFourReferralForms(bad), {
        P036: null,
        P060: null,
        P1324: null,
        P054: null,
      });
    }

    const missingSome = selectFourReferralForms(
      makePhieuIn({ omitForms: ["P060", "P1324"], includeDecoys: true })
    );
    assert.equal(missingSome.P060, null);
    assert.equal(missingSome.P1324, null);
    assert.equal(missingSome.P036.formCode, "P036");
    assert.equal(missingSome.P054.formCode, "P054");
  });

  it("3. isFormEntrySigned & extractFourFormStatuses cover unsigned, Level-1 signed soCapKy=2, 1/2 vs 2/2 P060, empty dsSoPhieu, and P054 correlation", () => {
    const entryCases = [
      { name: "null", entry: null, expected: false },
      { name: "empty object", entry: {}, expected: false },
      { name: "trangThai 0, no lichSuKyId, empty dsChuKy", entry: { trangThai: 0, lichSuKyId: null, dsChuKy: [] }, expected: false },
      { name: "trangThai boolean true does not count", entry: { trangThai: true, lichSuKyId: null, dsChuKy: [] }, expected: false },
      { name: "non-numeric trangThai", entry: { trangThai: "abc", lichSuKyId: null, dsChuKy: [] }, expected: false },
      { name: "trangThai 10 with soCapKy 2", entry: { trangThai: 10, soCapKy: 2, lichSuKyId: null, dsChuKy: [] }, expected: true },
      { name: "string trangThai '10'", entry: { trangThai: "10" }, expected: true },
      { name: "lichSuKyId 0", entry: { trangThai: 0, lichSuKyId: 0 }, expected: true },
      { name: "non-empty dsChuKy", entry: { trangThai: 0, lichSuKyId: null, dsChuKy: [{}] }, expected: true },
    ];
    for (const tc of entryCases) {
      assert.equal(isFormEntrySigned(tc.entry), tc.expected, tc.name);
    }

    // All 4 unsigned
    const allUnsigned = extractFourFormStatuses({
      phieuInPayload: makePhieuIn(),
      referralList: { data: [{ id: 47780, soPhieu: "25001/2026/GCT", vienChuyenDen: { ten: "BV ĐK Vĩnh Phúc" } }] },
    });
    assert.equal(allUnsigned.existingFormsCount, 4);
    assert.equal(allUnsigned.signedFormsCount, 0);
    assert.equal(allUnsigned.allFourSigned, false);
    assert.equal(allUnsigned.hasExistingReferral, true);
    assert.equal(allUnsigned.chuyenVienId, 47780);
    assert.equal(allUnsigned.soPhieu, "25001/2026/GCT");
    assert.equal(allUnsigned.hospitalName, "BV ĐK Vĩnh Phúc");
    assert.equal(allUnsigned.forms.P054.exists, true);

    // All 4 Level-1 signed (including soCapKy: 2 on P036 and P060)
    const allSigned = extractFourFormStatuses({
      phieuInPayload: makePhieuIn({
        p036Entries: [
          {
            baoCaoId: 128,
            maPhieu: "P036",
            soPhieu: "587722",
            soCapKy: 2,
            trangThai: 10,
            lichSuKyId: 3391468,
            dsChuKy: makeSignedDetails({ id: 3391468 }),
          },
        ],
        p060Entries: [
          {
            baoCaoId: 130,
            maPhieu: "P060",
            soPhieu: "20119758",
            soCapKy: 2,
            trangThai: 10,
            lichSuKyId: 3391469,
            dsChuKy: makeSignedDetails({ id: 3391469 }),
            thoiGianThucHien: "2026-11-27T07:11:34+07:00",
          },
        ],
        p1324Entries: [
          {
            baoCaoId: 53,
            maPhieu: "P1324",
            soPhieu: "587722",
            soCapKy: 1,
            trangThai: 10,
            lichSuKyId: 3391441,
            dsChuKy: makeSignedDetails({ id: 3391441 }),
          },
        ],
        p054Entries: [
          {
            baoCaoId: 7,
            maPhieu: "P054",
            soPhieu: "47780",
            soCapKy: 1,
            trangThai: 10,
            lichSuKyId: 3391394,
            dsChuKy: makeSignedDetails({ id: 3391394, nguoiKyId: 1001, tenNguoiKy: "Vũ Văn Cường", quyenKyId: 2202 }),
            ten1: "Bệnh viện Đa khoa Vĩnh Phúc",
            thoiGianThucHien: "2026-12-03T11:00:00+07:00",
          },
        ],
      }),
      referralList: [{ id: 47780, soPhieu: "25001/2026/GCT", vienChuyenDen: { ten: "BV ĐK Vĩnh Phúc" } }],
    });
    assert.equal(allSigned.existingFormsCount, 4);
    assert.equal(allSigned.signedFormsCount, 4);
    assert.equal(allSigned.allFourSigned, true);
    assert.equal(allSigned.signed, true);
    assert.equal(allSigned.signerName, "Vũ Văn Cường");
    assert.equal(allSigned.forms.P036.signerName, "Bùi Hải Nam");
    assert.equal(allSigned.forms.P060.signed, true);

    // Multi-surgery P060 partial 1/2 vs 2/2
    const partialP060 = extractFourFormStatuses({
      phieuInPayload: makePhieuIn({
        p036Entries: [{ maPhieu: "P036", soPhieu: "587722", trangThai: 10, lichSuKyId: 1, dsChuKy: makeSignedDetails() }],
        p060Entries: [
          { maPhieu: "P060", soPhieu: "20119758", soCapKy: 2, trangThai: 10, lichSuKyId: 2, dsChuKy: makeSignedDetails(), thoiGianThucHien: "2026-11-27T07:11:34+07:00" },
          { maPhieu: "P060", soPhieu: "20119999", soCapKy: 2, trangThai: 0, lichSuKyId: null, dsChuKy: [], thoiGianThucHien: "2026-11-28T09:00:00+07:00" },
        ],
        p1324Entries: [{ maPhieu: "P1324", soPhieu: "587722", trangThai: 10, lichSuKyId: 3, dsChuKy: makeSignedDetails() }],
        p054Entries: [{ maPhieu: "P054", soPhieu: "47780", trangThai: 10, lichSuKyId: 4, dsChuKy: makeSignedDetails() }],
      }),
      referralList: [{ id: 47780, soPhieu: "25001/2026/GCT" }],
    });
    assert.equal(partialP060.forms.P060.exists, true);
    assert.equal(partialP060.forms.P060.totalCount, 2);
    assert.equal(partialP060.forms.P060.signedCount, 1);
    assert.equal(partialP060.forms.P060.signed, false);
    assert.deepEqual(partialP060.forms.P060.unsignedItems.map((i) => i.soPhieu), ["20119999"]);
    assert.deepEqual(partialP060.forms.P060.signedItems.map((i) => i.soPhieu), ["20119758"]);
    assert.equal(partialP060.signedFormsCount, 3);
    assert.equal(partialP060.allFourSigned, false);

    // Single-item P036/P1324 with historical entries resolves newest entry only
    const historicalSingle = extractFourFormStatuses({
      phieuInPayload: makePhieuIn({
        p036Entries: [
          { maPhieu: "P036", soPhieu: "OLD", trangThai: 0, lichSuKyId: null, dsChuKy: [], thoiGianThucHien: "2026-11-01T08:00:00+07:00" },
          { maPhieu: "P036", soPhieu: "NEW", trangThai: 10, lichSuKyId: 99, dsChuKy: makeSignedDetails(), thoiGianThucHien: "2026-12-01T08:00:00+07:00" },
        ],
        p1324Entries: [
          { maPhieu: "P1324", soPhieu: "OLD", trangThai: 10, lichSuKyId: 77, dsChuKy: makeSignedDetails(), thoiGianThucHien: "2026-11-01T08:00:00+07:00" },
          { maPhieu: "P1324", soPhieu: "NEW", trangThai: 0, lichSuKyId: null, dsChuKy: [], thoiGianThucHien: "2026-12-01T08:00:00+07:00" },
        ],
      }),
    });
    assert.equal(historicalSingle.forms.P036.totalCount, 1);
    assert.equal(historicalSingle.forms.P036.signed, true);
    assert.equal(historicalSingle.forms.P1324.totalCount, 1);
    assert.equal(historicalSingle.forms.P1324.signed, false);

    // Missing P036/P060/P1324 (empty dsSoPhieu) + missing P054 (referralList: [])
    const missingForms = extractFourFormStatuses({
      phieuInPayload: makePhieuIn({
        p036Entries: [],
        p060Entries: [],
        p1324Entries: [],
        p054Entries: [{ maPhieu: "P054", soPhieu: "47780", trangThai: 0, lichSuKyId: null, dsChuKy: [] }],
      }),
      referralList: [],
    });
    assert.equal(missingForms.forms.P036.exists, false);
    assert.equal(missingForms.forms.P060.exists, false);
    assert.equal(missingForms.forms.P1324.exists, false);
    assert.equal(missingForms.forms.P054.exists, false);
    assert.equal(missingForms.hasExistingReferral, false);
    assert.equal(missingForms.chuyenVienId, null);
    assert.equal(missingForms.existingFormsCount, 0);
    assert.equal(missingForms.allFourSigned, false);

    // Omitted referralList falls back to P054 dsSoPhieu entry
    const omittedList = extractFourFormStatuses({ phieuInPayload: makePhieuIn() });
    assert.equal(omittedList.hasExistingReferral, true);
    assert.equal(omittedList.forms.P054.exists, true);
    assert.equal(omittedList.chuyenVienId, 47780);
    assert.equal(omittedList.soPhieu, "47780");
    assert.equal(omittedList.hospitalName, "Bệnh viện Đa khoa Vĩnh Phúc");

    // Empty phieuIn P054 dsSoPhieu but referralList has created record
    const prePrintP054 = extractFourFormStatuses({
      phieuInPayload: makePhieuIn({ p054Entries: [] }),
      referralList: { data: [{ id: 47781, soPhieu: "25002/2026/GCT", vienChuyenDen: { ten: "BV Bạch Mai" } }] },
    });
    assert.equal(prePrintP054.hasExistingReferral, true);
    assert.equal(prePrintP054.forms.P054.exists, true);
    assert.equal(prePrintP054.chuyenVienId, 47781);
    assert.equal(prePrintP054.forms.P054.signed, false);

    // Null inputs
    const emptyStatus = extractFourFormStatuses();
    assert.equal(emptyStatus.existingFormsCount, 0);
    assert.equal(emptyStatus.allFourSigned, false);
    assert.equal(emptyStatus.hasExistingReferral, false);
    assert.equal(emptyStatus.forms.P054.exists, false);
  });

  it("4. resolveLoggedInSignerFromPermissionCatalog and extractPrintReportId validate IDs and response shapes", () => {
    const catalog = {
      code: 0,
      data: [
        { id: 3506, ma: "VD001", ten: "Admin" },
        { id: 4586, ma: "VD01299", ten: "Bùi Hải Nam" },
      ],
    };

    const okRes = resolveLoggedInSignerFromPermissionCatalog(catalog, {
      nhanVienId: 4586,
      userName: "nam.bh",
      fullName: "Bùi Hải Nam",
    });
    assert.deepEqual(okRes, {
      ok: true,
      signer: {
        id: 4586,
        ma: "VD01299",
        ten: "Bùi Hải Nam",
        display: "VD01299 - Bùi Hải Nam",
      },
    });

    const arrayCatalogOk = resolveLoggedInSignerFromPermissionCatalog(
      [{ id: "4586", ma: "VD01299", ten: "Bùi Hải Nam" }],
      { nhanVienId: "4586" }
    );
    assert.equal(arrayCatalogOk.ok, true);
    assert.equal(arrayCatalogOk.signer.id, 4586);

    const missingPerm = resolveLoggedInSignerFromPermissionCatalog(catalog, { nhanVienId: 9999 });
    assert.equal(missingPerm.ok, false);
    assert.equal(missingPerm.code, "SIGNER_MISSING_LOGIN_PERMISSION");

    for (const badJwt of [null, undefined, {}, { nhanVienId: 0 }, { nhanVienId: "abc" }, { nhanVienId: -5 }]) {
      const badRes = resolveLoggedInSignerFromPermissionCatalog(catalog, badJwt);
      assert.equal(badRes.ok, false);
      assert.equal(badRes.code, "SIGNER_MISSING_LOGIN_PERMISSION");
    }

    assert.equal(extractPrintReportId({ id: 3391468 }, "object"), 3391468);
    assert.equal(extractPrintReportId({ id: "3391468" }, "object"), 3391468);
    assert.equal(extractPrintReportId([{ id: 3391469 }], "array"), 3391469);
    assert.equal(extractPrintReportId([{ id: "3391469" }], "array"), 3391469);

    assert.equal(extractPrintReportId([{ id: 3391469 }], "object"), null);
    assert.equal(extractPrintReportId({ id: 3391468 }, "array"), null);
    assert.equal(extractPrintReportId([], "array"), null);
    assert.equal(extractPrintReportId({}, "object"), null);
    assert.equal(extractPrintReportId(null, "object"), null);
    assert.equal(extractPrintReportId({ id: 0 }, "object"), null);
    assert.equal(extractPrintReportId({ id: -1 }, "object"), null);
    assert.equal(extractPrintReportId({ id: 1.5 }, "object"), null);
    assert.equal(extractPrintReportId({ id: 12 }, "unknown"), null);
  });

  it("5. computeReferralFourFormsDisplay produces exact badges, tones, error banners, and strict 4/4 button lock", () => {
    const unchecked = computeReferralFourFormsDisplay({ checked: false });
    assert.equal(unchecked.allFourSigned, false);
    assert.equal(unchecked.headerBadgeText, "Chưa kiểm tra");
    assert.equal(unchecked.headerBadgeTone, "badge-muted");
    assert.equal(unchecked.buttonText, "Gán kí 4 tờ chuyển tuyến");
    assert.equal(unchecked.buttonDisabledReason, null);
    assert.deepEqual(unchecked.subBadges, {
      P036: { text: "P036: Chưa kiểm tra", tone: "badge-muted", tooltip: "P036 — Giấy ra viện: Chưa kiểm tra" },
      P060: { text: "P060: Chưa kiểm tra", tone: "badge-muted", tooltip: "P060 — Giấy chứng nhận PT: Chưa kiểm tra" },
      P1324: { text: "P1324: Chưa kiểm tra", tone: "badge-muted", tooltip: "P1324 — Giấy hẹn khám: Chưa kiểm tra" },
      P054: { text: "P054: Chưa kiểm tra", tone: "badge-muted", tooltip: "P054 — Giấy chuyển tuyến: Chưa kiểm tra" },
    });

    const mixedStatus = extractFourFormStatuses({
      phieuInPayload: makePhieuIn({
        p036Entries: [{ maPhieu: "P036", trangThai: 10, lichSuKyId: 1 }],
        p060Entries: [
          { maPhieu: "P060", soPhieu: "1", trangThai: 10, lichSuKyId: 2 },
          { maPhieu: "P060", soPhieu: "2", trangThai: 0, lichSuKyId: null },
        ],
        p1324Entries: [],
        p054Entries: [],
      }),
      referralList: [],
    });
    const mixedDisplay = computeReferralFourFormsDisplay({
      checked: true,
      allFourSigned: true, // must NOT override missing/partial forms
      forms: mixedStatus.forms,
    });
    assert.equal(mixedDisplay.allFourSigned, false);
    assert.equal(mixedDisplay.headerBadgeText, "Thiếu P054");
    assert.equal(mixedDisplay.headerBadgeTone, "badge-warn");
    assert.equal(mixedDisplay.buttonText, "Gán kí 4 tờ chuyển tuyến");
    assert.equal(mixedDisplay.buttonDisabledReason, null);
    assert.deepEqual(mixedDisplay.subBadges, {
      P036: { text: "P036: Đã ký", tone: "badge-ok", tooltip: "P036 — Giấy ra viện: Đã ký" },
      P060: { text: "P060: 1/2 đã ký", tone: "badge-warn", tooltip: "P060 — Giấy chứng nhận PT: 1/2 đã ký" },
      P1324: { text: "P1324: Không có", tone: "badge-muted", tooltip: "P1324 — Giấy hẹn khám: Không có" },
      P054: { text: "P054: Chưa tạo", tone: "badge-warn", tooltip: "P054 — Giấy chuyển tuyến: Chưa tạo" },
    });

    const failedDisplay = computeReferralFourFormsDisplay({
      checked: true,
      failedForm: "P060",
      forms: {
        P036: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P060: { exists: true, signed: false, totalCount: 2, signedCount: 1 },
        P1324: { exists: true, signed: false, totalCount: 1, signedCount: 0 },
        P054: { exists: true, signed: false, totalCount: 1, signedCount: 0 },
      },
    });
    assert.equal(failedDisplay.headerBadgeText, "Lỗi ở P060");
    assert.equal(failedDisplay.headerBadgeTone, "badge-error");
    assert.deepEqual(failedDisplay.subBadges.P060, {
      text: "P060: Lỗi",
      tone: "badge-error",
      tooltip: "P060 — Giấy chứng nhận PT: Lỗi",
    });
    assert.deepEqual(failedDisplay.subBadges.P1324, {
      text: "P1324: Chưa ký",
      tone: "badge-warn",
      tooltip: "P1324 — Giấy hẹn khám: Chưa ký",
    });

    const allSignedDisplay = computeReferralFourFormsDisplay({
      checked: true,
      forms: {
        P036: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P060: { exists: true, signed: true, totalCount: 2, signedCount: 2 },
        P1324: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
        P054: { exists: true, signed: true, totalCount: 1, signedCount: 1 },
      },
    });
    assert.equal(allSignedDisplay.allFourSigned, true);
    assert.equal(allSignedDisplay.headerBadgeText, "Đủ 4/4");
    assert.equal(allSignedDisplay.headerBadgeTone, "badge-ok");
    assert.deepEqual(allSignedDisplay.subBadges.P060, {
      text: "P060: 2/2 đã ký",
      tone: "badge-ok",
      tooltip: "P060 — Giấy chứng nhận PT: 2/2 đã ký",
    });
    assert.equal(allSignedDisplay.buttonText, "Đã gán ký");
    assert.equal(allSignedDisplay.buttonDisabledReason, "all_signed");

    const busyDisplay = computeReferralFourFormsDisplay({
      checked: true,
      busy: true,
      forms: mixedStatus.forms,
    });
    assert.equal(busyDisplay.buttonText, "Đang gán kí 4 tờ...");
    assert.equal(busyDisplay.buttonDisabledReason, "busy");
  });

  it("6. keeps constants.js and referral-domain.js pure (no DOM, Chrome API, or fetch calls)", () => {
    for (const fileName of ["constants.js", "referral-domain.js"]) {
      const source = fs.readFileSync(path.join(SHARED_DIR, fileName), "utf8");
      assert.equal(/\b(?:document|window|chrome)\.\w/.test(source), false, `${fileName} DOM/chrome`);
      assert.equal(/\bfetch\s*\(/.test(source), false, `${fileName} fetch`);
    }
  });
});
