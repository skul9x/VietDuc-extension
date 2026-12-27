import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PREOP_CARE_LEVEL_ID,
  PREOP_CARE_PROGRESS_BY_CASE,
  PREOP_DIAGNOSIS_SOURCES,
  PREOP_MISSING_DIAGNOSIS_CODE,
  PREOP_MISSING_DIAGNOSIS_MESSAGE,
  PREOP_TREATMENT_SHEET_TYPE,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import {
  buildP088PreSignPatchPayload,
  buildTreatmentSheetCreatePayload,
  buildTreatmentSheetDiagnosisPatchPayload,
  formatPreopDiagnosisFallbackWarning,
  hasTreatmentSheetDiagnosis,
  isTreatmentSheetDiagnosisEmpty,
  mergeP088PatchedSheet,
  resolvePreopDiagnosis,
  selectLatestTreatmentSheetWithDiagnosis,
} from "../src/shared/preop-domain.js";
import { formatPreopActionOutcome } from "../src/shared/ui-helpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

describe("v5.8 Phase 01: Pre-Op Diagnosis Domain & Outcome Formatting", () => {
  it("1. resolves all 4 diagnosis tiers in strict priority order with provenance & episode guards", async (t) => {
    assert.equal(Object.isFrozen(PREOP_DIAGNOSIS_SOURCES), true);
    assert.deepEqual(PREOP_DIAGNOSIS_SOURCES, {
      LATEST_SHEET: "latest_sheet",
      NOI_TRU_MAIN: "noi_tru_main",
      OTHER_WARD_SHEET: "other_ward_sheet",
      ADMISSION: "admission",
      COVER_SHEET: "cover_sheet",
      TONG_KET: "tong_ket",
      NONE: "none",
    });
    assert.equal(PREOP_MISSING_DIAGNOSIS_CODE, "MISSING_DIAGNOSIS");
    assert.match(PREOP_MISSING_DIAGNOSIS_MESSAGE, /chưa có chẩn đoán/);

    const icdSpine = { id: 8606, ma: "S12.90", ten: "Gãy cổ, phần không xác định, gãy kín" };
    const icdSecondary = { id: 15528, ma: "V27.1", ten: "Người đi xe máy bị thương" };
    const icdOtherWard = { id: 15353, ma: "S06.00", ten: "Chấn động não" };
    const icdAdmission = { id: 9201, ma: "M51.1", ten: "Rối loạn đĩa đệm thắt lưng" };
    const icdCover = { id: 9302, ma: "S32.0", ten: "Gãy đốt sống thắt lưng" };

    await t.test("Tier 1 (latest_sheet): skips newer empty sheet and keeps usedFallback: false", () => {
      const sameWardSheets = [
        {
          id: 1001,
          nbDotDieuTriId: 597314,
          thoiGianYLenh: "2026-12-03T08:00:00+07:00",
          dsCdChinh: [icdSpine],
          dsCdChinhId: [8606],
          dsCdKemTheo: [icdSecondary],
          dsCdKemTheoId: [15528],
          moTa: "S12.90 - Gãy cổ, phần không xác định, gãy kín/ V27.1 - Người đi xe máy bị thương",
        },
        {
          id: 1002,
          nbDotDieuTriId: 597314,
          thoiGianYLenh: "2026-12-03T12:00:00+07:00",
          dsCdChinh: [],
          dsCdChinhId: [],
        },
      ];

      const resolved = resolvePreopDiagnosis({
        patientId: 597314,
        sameWardSheets,
        noiTruDetail: { id: 597314, dsCdChinh: [icdAdmission], dsCdChinhId: [9201] },
        otherWardSheets: [{ id: 900, nbDotDieuTriId: 597314, dsCdChinh: [icdOtherWard] }],
      });

      assert.equal(resolved.valid, true);
      assert.equal(resolved.source, PREOP_DIAGNOSIS_SOURCES.LATEST_SHEET);
      assert.equal(resolved.tier, 1);
      assert.equal(resolved.usedFallback, false);
      assert.equal(resolved.needsMetadataLookup, false);
      assert.equal(resolved.summaryLabel, "S12.90");
      assert.equal(resolved.warningMessage, null);
      assert.deepEqual(resolved.dsCdChinhId, [8606]);
      assert.deepEqual(resolved.dsCdKemTheoId, [15528]);
    });

    await t.test("Tier 1 rejects cross-episode sheets and falls through to Tier 2 (noi_tru_main)", () => {
      const resolved = resolvePreopDiagnosis({
        patientId: 597314,
        sameWardSheets: [
          {
            id: 2001,
            nbDotDieuTriId: 999999,
            thoiGianYLenh: "2026-12-03T12:00:00+07:00",
            dsCdChinh: [icdOtherWard],
            dsCdChinhId: [15353],
          },
        ],
        noiTruDetail: {
          id: 597314,
          dsCdChinhId: [8606],
          maCdChinh: "S12.90",
          tenCdChinh: "Gãy cổ, phần không xác định, gãy kín",
          dsCdKemTheoId: [15528],
          cdKemTheo: "V27.1-Người đi xe máy bị thương",
        },
      });

      assert.equal(resolved.valid, true);
      assert.equal(resolved.source, PREOP_DIAGNOSIS_SOURCES.NOI_TRU_MAIN);
      assert.equal(resolved.tier, 2);
      assert.equal(resolved.usedFallback, false);
      assert.equal(resolved.needsMetadataLookup, false);
      assert.equal(resolved.warningMessage, null);
      assert.equal(resolved.summaryLabel, "S12.90");
      assert.deepEqual(resolved.dsCdChinh[0], {
        id: 8606,
        ma: "S12.90",
        ten: "Gãy cổ, phần không xác định, gãy kín",
      });
      assert.deepEqual(resolved.dsCdKemTheo[0], {
        id: 15528,
        ma: "V27.1",
        ten: "Người đi xe máy bị thương",
      });
    });

    await t.test("Tier 3 (other_ward_sheet): skips newer empty sheet, respects excludeSheetId, sets usedFallback: true", () => {
      const otherWardSheets = [
        {
          id: 801,
          nbDotDieuTriId: 597314,
          thoiGianYLenh: "2026-12-03T05:00:00+07:00",
          dsCdChinh: [icdOtherWard],
          dsCdChinhId: [15353],
        },
        {
          id: 802,
          nbDotDieuTriId: 597314,
          thoiGianYLenh: "2026-12-03T07:00:00+07:00",
          dsCdChinh: [icdSpine],
          dsCdChinhId: [8606],
        },
        {
          id: 803,
          nbDotDieuTriId: 597314,
          thoiGianYLenh: "2026-12-03T09:00:00+07:00",
          dsCdChinh: [],
          dsCdChinhId: [],
        },
      ];

      const picked = selectLatestTreatmentSheetWithDiagnosis(otherWardSheets, {
        patientId: 597314,
        excludeSheetId: 802,
      });
      assert.equal(picked.id, 801);

      const resolved = resolvePreopDiagnosis({
        patientId: 597314,
        latestSheet: { id: 901, nbDotDieuTriId: 597314, dsCdChinh: [], dsCdChinhId: [] },
        noiTruDetail: { id: 597314, dsCdChinh: [], dsCdChinhId: [], dsCdVaoVien: [icdAdmission] },
        otherWardSheets,
      });

      assert.equal(resolved.valid, true);
      assert.equal(resolved.source, PREOP_DIAGNOSIS_SOURCES.OTHER_WARD_SHEET);
      assert.equal(resolved.tier, 3);
      assert.equal(resolved.usedFallback, true);
      assert.equal(resolved.summaryLabel, "S12.90");
      assert.match(resolved.warningMessage, /tờ điều trị khoa khác \(S12\.90\)/);
    });

    await t.test("Tier 4.1 (admission): resolves dsCdVaoVien & synthesizes bare admission IDs from maCdVaoVien/tenCdVaoVien", () => {
      const resolved = resolvePreopDiagnosis({
        patientId: 597314,
        noiTruDetail: {
          id: 597314,
          dsCdChinh: [],
          dsCdChinhId: [],
          dsCdVaoVienId: [9201],
          maCdVaoVien: "M51.1",
          tenCdVaoVien: "Rối loạn đĩa đệm thắt lưng, có bệnh rễ thần kinh",
          dsCdVaoVienKemTheoId: [15528],
          cdVaoVienKemTheo: "V27.1-Người đi xe máy bị thương",
        },
      });

      assert.equal(resolved.valid, true);
      assert.equal(resolved.source, PREOP_DIAGNOSIS_SOURCES.ADMISSION);
      assert.equal(resolved.tier, 4);
      assert.equal(resolved.usedFallback, true);
      assert.equal(resolved.needsMetadataLookup, false);
      assert.equal(resolved.summaryLabel, "M51.1");
      assert.match(resolved.warningMessage, /CĐ vào viện \(M51\.1\)/);
      assert.equal(resolved.tenCdChinh, "Rối loạn đĩa đệm thắt lưng, có bệnh rễ thần kinh");
      assert.deepEqual(resolved.dsCdKemTheoId, [15528]);
    });

    await t.test("Tier 4.2 (cover_sheet): follows cdVaoDieuTri -> cdKhoaKhamBenh -> dsCdVaoVienId -> benhAn.dsCdChinhId and hydrates bare IDs", () => {
      // Direct cover-sheet resolution priority
      const fromCdVaoDieuTri = resolvePreopDiagnosis({
        patientId: 582732,
        coverSheetData: {
          id: 582732,
          cdVaoDieuTri: icdCover,
          cdKhoaKhamBenh: icdOtherWard,
          dsCdVaoVienId: [15353],
          benhAn: { id: 582732, dsCdChinhId: [15353] },
        },
      });
      assert.equal(fromCdVaoDieuTri.source, PREOP_DIAGNOSIS_SOURCES.COVER_SHEET);
      assert.equal(fromCdVaoDieuTri.usedFallback, true);
      assert.equal(fromCdVaoDieuTri.summaryLabel, "S32.0");
      assert.match(fromCdVaoDieuTri.warningMessage, /Tờ bìa bệnh án \(S32\.0\)/);

      const fromCdKhoaKhamBenh = resolvePreopDiagnosis({
        patientId: 582732,
        coverSheetData: {
          id: 582732,
          cdVaoDieuTri: null,
          cdKhoaKhamBenh: icdOtherWard,
          benhAn: { id: 582732, dsCdChinhId: [9201] },
        },
      });
      assert.equal(fromCdKhoaKhamBenh.dsCdChinhId[0], 15353);
      assert.equal(fromCdKhoaKhamBenh.summaryLabel, "S06.00");

      const fromCoverBareIds = resolvePreopDiagnosis({
        patientId: 582732,
        coverSheetData: {
          id: 582732,
          dsCdVaoVienId: [9302],
          benhAn: { id: 582732, dsCdChinhId: [15353] },
        },
      });
      assert.deepEqual(fromCoverBareIds.dsCdChinhId, [9302]);
      assert.equal(fromCoverBareIds.needsMetadataLookup, true);

      // Cover sheet hydrates bare ID on Tier 2 noiTruDetail while preserving Tier 2 provenance
      const hydratedNoiTru = resolvePreopDiagnosis({
        patientId: 582732,
        noiTruDetail: { id: 582732, dsCdChinhId: [15353] },
        coverSheetData: {
          id: 582732,
          cdVaoDieuTri: icdOtherWard,
        },
      });
      assert.equal(hydratedNoiTru.source, PREOP_DIAGNOSIS_SOURCES.NOI_TRU_MAIN);
      assert.equal(hydratedNoiTru.usedFallback, false);
      assert.equal(hydratedNoiTru.needsMetadataLookup, false);
      assert.equal(hydratedNoiTru.summaryLabel, "S06.00");
      assert.equal(hydratedNoiTru.maCdChinh, "S06.00");
      assert.equal(hydratedNoiTru.tenCdChinh, "Chấn động não");
    });

    await t.test("Tier 4.3 (tong_ket): falls back to patientDetail.nbTongKetRaVien and preserves clinical fractions like 1/3", () => {
      const resolved = resolvePreopDiagnosis({
        patientId: 597314,
        patientDetail: {
          id: 597314,
          nbTongKetRaVien: {
            dsCdChinhId: [8606],
            dsCdVaoVienKemTheoId: [15528],
            moTaVaoVien: "S72.3 - Gãy 1/3 giữa xương đùi/ V27.1 - Người đi xe máy bị thương",
            cdSoBo: "S72.3 - Gãy 1/3 giữa xương đùi",
          },
        },
      });

      assert.equal(resolved.valid, true);
      assert.equal(resolved.source, PREOP_DIAGNOSIS_SOURCES.TONG_KET);
      assert.equal(resolved.tier, 4);
      assert.equal(resolved.usedFallback, true);
      assert.equal(resolved.needsMetadataLookup, false);
      assert.equal(resolved.summaryLabel, "S72.3");
      assert.equal(resolved.maCdChinh, "S72.3");
      assert.equal(resolved.tenCdChinh, "Gãy 1/3 giữa xương đùi");
      assert.equal(resolved.maCdKemTheo, "V27.1");
      assert.match(resolved.warningMessage, /tổng kết bệnh án \(S72\.3\)/);

      const selfHealWarn = formatPreopDiagnosisFallbackWarning(resolved, { selfHealed: true });
      assert.match(selfHealWarn, /tự bổ sung CĐ từ tổng kết bệnh án \(S72\.3\) trước khi ký P088/);
    });
  });

  it("2. handles bare-ID needsMetadataLookup, empty charts (valid: false, zero fabricated ICDs), and prototype safety", () => {
    const barePrimary = resolvePreopDiagnosis({
      patientId: 582732,
      noiTruDetail: { id: 582732, dsCdChinhId: [15353] },
    });
    assert.equal(barePrimary.valid, true);
    assert.equal(barePrimary.needsMetadataLookup, true);
    assert.equal(barePrimary.summaryLabel, "ICD #15353");
    assert.deepEqual(barePrimary.dsCdChinhId, [15353]);

    const bareSecondary = resolvePreopDiagnosis({
      patientId: 582732,
      noiTruDetail: {
        id: 582732,
        dsCdChinh: [{ id: 15353, ma: "S06.00", ten: "Chấn động não" }],
        dsCdKemTheoId: [15528],
      },
    });
    assert.equal(bareSecondary.valid, true);
    assert.equal(bareSecondary.needsMetadataLookup, true);
    assert.deepEqual(bareSecondary.dsCdKemTheoId, [15528]);

    // Blank patient chart -> valid: false, source: "none", zero fabricated ICDs
    const blankChart = resolvePreopDiagnosis({
      patientId: 599999,
      latestSheet: { id: 1, nbDotDieuTriId: 599999, dsCdChinh: [], dsCdChinhId: [] },
      noiTruDetail: { id: 599999, dsCdChinh: [], dsCdChinhId: [], dsCdVaoVien: [], dsCdVaoVienId: [] },
      otherWardSheets: [],
      coverSheetData: { id: 599999, dsCdVaoVienId: [], benhAn: { dsCdChinhId: [] } },
      patientDetail: { id: 599999, nbTongKetRaVien: { dsCdChinhId: null, dsCdVaoVienId: [] } },
    });
    assert.equal(blankChart.valid, false);
    assert.equal(blankChart.source, PREOP_DIAGNOSIS_SOURCES.NONE);
    assert.equal(blankChart.tier, null);
    assert.equal(blankChart.usedFallback, false);
    assert.equal(blankChart.needsMetadataLookup, false);
    assert.equal(blankChart.summaryLabel, "");
    assert.equal(blankChart.warningMessage, null);
    assert.deepEqual(blankChart.dsCdChinh, []);
    assert.deepEqual(blankChart.dsCdChinhId, []);
    assert.deepEqual(blankChart.dsCdKemTheo, []);
    assert.deepEqual(blankChart.dsCdKemTheoId, []);
    assert.equal(blankChart.moTa, "");

    // Malformed & prototype-pollution inputs must never throw or pollute Object.prototype
    for (const malformed of [null, undefined, 123, "bad", []]) {
      assert.equal(resolvePreopDiagnosis(malformed).valid, false);
      assert.equal(hasTreatmentSheetDiagnosis(malformed), false);
      assert.equal(isTreatmentSheetDiagnosisEmpty(malformed), true);
      assert.equal(formatPreopDiagnosisFallbackWarning(malformed), null);
    }

    const pollutedIcd = JSON.parse('{"id": 8606, "ma": "S12.90", "ten": "Gãy cổ", "__proto__": {"polluted": true}}');
    const pollutedDetail = JSON.parse('{"id": 597314, "__proto__": {"polluted": true}}');
    pollutedDetail.dsCdChinh = [pollutedIcd];
    const safeResolved = resolvePreopDiagnosis({ patientId: 597314, noiTruDetail: pollutedDetail });
    assert.equal(safeResolved.valid, true);
    assert.equal(({}).polluted, undefined);
  });

  it("3. verifies sheet completeness check, create payload fallback, backfill patch, and P088 bare-entity preservation", () => {
    assert.equal(hasTreatmentSheetDiagnosis({ dsCdChinh: [{ id: 8606 }] }), true);
    assert.equal(hasTreatmentSheetDiagnosis({ dsCdChinhId: [8606] }), true);
    assert.equal(hasTreatmentSheetDiagnosis({ dsCdChinh: [], dsCdChinhId: [] }), false);
    assert.equal(hasTreatmentSheetDiagnosis({ dsCdChinhId: [0, -1, null, "bad"] }), false);
    assert.equal(isTreatmentSheetDiagnosisEmpty({ dsCdChinhId: [] }), true);
    assert.equal(isTreatmentSheetDiagnosisEmpty({ dsCdChinhId: ["8606"] }), false);

    // Create payload via Tier 4 admission fallback
    const admissionCreatePayload = buildTreatmentSheetCreatePayload({
      patientId: 597314,
      signerNhanVienId: 11152,
      thoiGianYLenh: "2026-12-06 08:30:00",
      dienBienBenh: PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.LUNG],
      cheDoChamSocId: PREOP_CARE_LEVEL_ID,
      noiTruDetail: {
        id: 597314,
        khoaNbId: 180,
        dsCdChinh: [],
        dsCdChinhId: [],
        dsCdVaoVien: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ, phần không xác định, gãy kín" }],
        dsCdVaoVienId: [8606],
        dsCdVaoVienKemTheo: [{ id: 15528, ma: "V27.1", ten: "Tai nạn xe máy" }],
        dsCdVaoVienKemTheoId: [15528],
      },
      latestSheet: { id: 1200, nbDotDieuTriId: 597314, dsCdChinh: [], dsCdChinhId: [] },
    });
    assert.equal(admissionCreatePayload.loai, PREOP_TREATMENT_SHEET_TYPE);
    assert.deepEqual(admissionCreatePayload.dsCdChinhId, [8606]);
    assert.deepEqual(admissionCreatePayload.dsCdKemTheoId, [15528]);
    assert.equal(admissionCreatePayload.dsMoTaChinh[0].maChanDoan, "S12.90");
    assert.equal(admissionCreatePayload.moTaChanDoan.dsCdKemTheo[0].maChanDoan, "V27.1");
    assert.match(admissionCreatePayload.moTa, /S12\.90 - Gãy cổ/);

    // Diagnosis backfill PATCH payload preserves sheet attributes & numeric nbDotDieuTriId
    const resolvedForPatch = resolvePreopDiagnosis({
      patientId: 597314,
      noiTruDetail: {
        id: 597314,
        dsCdVaoVien: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ" }],
        dsCdVaoVienKemTheo: [{ id: 15528, ma: "V27.1", ten: "Tai nạn xe máy" }],
      },
    });
    const rawEmptySheet = JSON.parse(
      '{"id":1281905,"nbDotDieuTriId":"597314","dienBienBenh":"suất ăn","cheDoChamSocId":null,"yKienTruongKhoa":"Đồng ý","dsThuoc":[{"id":7000,"sttHienThi":1}],"__proto__":{"polluted":true}}'
    );
    const backfillPatch = buildTreatmentSheetDiagnosisPatchPayload(rawEmptySheet, resolvedForPatch, {
      listPhieu: [{ ma: "P088" }],
    });
    assert.equal(backfillPatch.id, 1281905);
    assert.equal(backfillPatch.nbDotDieuTriId, 597314);
    assert.equal(typeof backfillPatch.nbDotDieuTriId, "number");
    assert.equal(backfillPatch.dienBienBenh, "suất ăn");
    assert.equal(backfillPatch.yKienTruongKhoa, "Đồng ý");
    assert.equal(backfillPatch.dsThuoc.length, 1);
    assert.equal(backfillPatch.listPhieu.length, 1);
    assert.deepEqual(backfillPatch.dsCdChinhId, [8606]);
    assert.deepEqual(backfillPatch.dsCdKemTheoId, [15528]);
    assert.equal(backfillPatch.maCdChinh, "S12.90");
    assert.equal(backfillPatch.tenCdChinh, "Gãy cổ");
    assert.equal(backfillPatch.cdChinh, "S12.90-Gãy cổ");
    assert.equal(backfillPatch.maCdKemTheo, "V27.1");
    assert.equal(backfillPatch.tenCdKemTheo, "Tai nạn xe máy");
    assert.equal(backfillPatch.cdKemTheo, "V27.1-Tai nạn xe máy");
    assert.equal(backfillPatch.dsMoTaChinh[0].maChanDoan, "S12.90");
    assert.equal(backfillPatch.dsMoTaKemTheo[0].maChanDoan, "V27.1");
    assert.equal(backfillPatch.moTaChanDoan.dsCdChinh[0].maChanDoan, "S12.90");
    assert.equal(({}).polluted, undefined);

    // P088 pre-sign patch + bare-entity PATCH response merge preservation
    const preSignPatch = buildP088PreSignPatchPayload(
      {
        id: 597314,
        dsToDieuTri: [
          {
            id: 1281905,
            trangThai: 10,
            dsThuoc: [{ id: 7000, sttHienThi: 1, thuocChiDinhNgoai: false }],
          },
        ],
      },
      { forceDeptHeadAgree: true, resolvedDiagnosis: resolvedForPatch }
    );
    assert.deepEqual(preSignPatch.dsCdChinhId, [8606]);
    assert.equal(preSignPatch.cdChinhMoTa, "S12.90-Gãy cổ");
    assert.equal(preSignPatch.moTaToDieuTri, "S12.90 - Gãy cổ/ V27.1 - Tai nạn xe máy");

    const barePatchResponse = JSON.parse(
      '{"id":1281905,"trangThai":20,"dsCdChinh":[],"dsCdChinhId":[],"dsCdKemTheo":[],"dsCdKemTheoId":[],"cdChinh":"","cdChinhMoTa":null,"maCdChinh":"","tenCdChinh":null,"moTa":"","moTaToDieuTri":"","moTaChanDoan":{"dsCdChinh":[],"dsCdKemTheo":[]},"dsThuoc":[],"yKienTruongKhoa":null,"__proto__":{"polluted":true}}'
    );
    const merged = mergeP088PatchedSheet(preSignPatch, barePatchResponse);
    assert.equal(merged.trangThai, 20);
    assert.deepEqual(merged.dsCdChinhId, [8606]);
    assert.deepEqual(merged.dsCdKemTheoId, [15528]);
    assert.equal(merged.dsCdChinh[0].ma, "S12.90");
    assert.equal(merged.cdChinh, "S12.90-Gãy cổ");
    assert.equal(merged.cdChinhMoTa, "S12.90-Gãy cổ");
    assert.equal(merged.maCdChinh, "S12.90");
    assert.equal(merged.tenCdChinh, "Gãy cổ");
    assert.equal(merged.moTa, "S12.90 - Gãy cổ/ V27.1 - Tai nạn xe máy");
    assert.equal(merged.moTaToDieuTri, "S12.90 - Gãy cổ/ V27.1 - Tai nạn xe máy");
    assert.equal(merged.moTaChanDoan.dsCdChinh[0].maChanDoan, "S12.90");
    assert.equal(merged.yKienTruongKhoa, "Đồng ý");
    assert.equal(merged.dsThuoc.length, 1);
    assert.equal(({}).polluted, undefined);
  });

  it("4. verifies formatPreopActionOutcome() across action-aware warnings, success, and error matrices", async (t) => {
    const cases = [
      {
        name: "care warning without explicit message uses care headline (with toDieuTriId)",
        actionKey: "care",
        response: {
          ok: true,
          data: { toDieuTriId: 1281905 },
          warnings: ["Đã tự lấy CĐ vào viện (S12.90) vì chưa có tờ điều trị trước đó."],
        },
        expected: {
          type: "warning",
          message: "Đã tạo Chăm sóc cấp 2 (Tờ #1281905) — tiếp theo: Thụt tháo (lưu ý):",
          details: ["Đã tự lấy CĐ vào viện (S12.90) vì chưa có tờ điều trị trước đó."],
        },
      },
      {
        name: "enema warning without explicit message uses enema headline",
        actionKey: "enema",
        response: { ok: true, warnings: ["Lưu ý kiểm tra giờ thực hiện."] },
        expected: {
          type: "warning",
          message: "Đã chỉ định Thụt tháo — tiếp theo: Thuốc cbm cs (lưu ý):",
          details: ["Lưu ý kiểm tra giờ thực hiện."],
        },
      },
      {
        name: "meal warning without explicit message uses meal headline (with dateKey)",
        actionKey: "meal",
        response: {
          ok: true,
          data: { dateKey: "2026-12-07" },
          warnings: ["Đã tự bổ sung CĐ vào viện (S12.90) trước khi ký P088."],
        },
        expected: {
          type: "warning",
          message: "Đã đặt Suất ăn (2026-12-07) & ký P088 thành công (lưu ý):",
          details: ["Đã tự bổ sung CĐ vào viện (S12.90) trước khi ký P088."],
        },
      },
      {
        name: "medicine warning without explicit message preserves legacy medicine out-of-stock headline",
        actionKey: "medicine",
        response: {
          ok: true,
          warnings: ["Agatop - 133ml: hết tồn kho", "", null, "  "],
        },
        expected: {
          type: "warning",
          message: "Đã kê thuốc còn tồn kho & ký P088 (có thuốc hết tồn kho):",
          details: ["Agatop - 133ml: hết tồn kho"],
        },
      },
      {
        name: "explicit response.message overrides action-aware fallback warning headline",
        actionKey: "care",
        response: {
          ok: true,
          message: "Thông báo tùy chỉnh:",
          warnings: ["Chi tiết cảnh báo"],
        },
        expected: {
          type: "warning",
          message: "Thông báo tùy chỉnh:",
          details: ["Chi tiết cảnh báo"],
        },
      },
      {
        name: "DUPLICATE_ENEMA warning preserved cleanly",
        actionKey: "enema",
        response: { ok: true, code: "DUPLICATE_ENEMA", warning: true },
        expected: {
          type: "warning",
          message: "Đã có Thụt tháo trên tờ điều trị này — chuyển sang bước Thuốc cbm cs.",
          details: [],
        },
      },
      {
        name: "care success",
        actionKey: "care",
        response: { ok: true, data: { toDieuTriId: 1281905 } },
        expected: {
          type: "success",
          message: "Đã tạo Chăm sóc cấp 2 (Tờ #1281905) — tiếp theo: Thụt tháo.",
          details: [],
        },
      },
      {
        name: "meal success",
        actionKey: "meal",
        response: { ok: true, data: { dateKey: "2026-12-07" } },
        expected: {
          type: "success",
          message: "Đã đặt Suất ăn (2026-12-07) & ký P088 thành công.",
          details: [],
        },
      },
      {
        name: "MISSING_DIAGNOSIS error with guidance callback",
        actionKey: "care",
        response: {
          ok: false,
          code: PREOP_MISSING_DIAGNOSIS_CODE,
          message: PREOP_MISSING_DIAGNOSIS_MESSAGE,
        },
        guidance: (msg, code) => `${msg} [${code}]`,
        expected: {
          type: "error",
          message: `${PREOP_MISSING_DIAGNOSIS_MESSAGE} [MISSING_DIAGNOSIS]`,
          details: [],
        },
      },
      {
        name: "prototype-safe unknown actionKey (__proto__) error fallback",
        actionKey: "__proto__",
        response: { ok: false },
        expected: {
          type: "error",
          message: "Thao tác chuẩn bị mổ thất bại.",
          details: [],
        },
      },
    ];

    for (const tc of cases) {
      await t.test(tc.name, () => {
        const outcome = formatPreopActionOutcome(tc.actionKey, tc.response, tc.guidance);
        assert.deepEqual(outcome, tc.expected);
      });
    }
  });

  it("5. verifies static purity of constants.js, preop-domain.js, and ui-helpers.js", () => {
    for (const fileName of ["constants.js", "preop-domain.js", "ui-helpers.js"]) {
      const source = fs.readFileSync(path.join(SHARED_DIR, fileName), "utf8");
      const codeOnly = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      assert.equal(
        /\b(window|document|chrome(?!-extension:))\b/.test(codeOnly),
        false,
        `${fileName} must not reference window, document, or chrome`
      );
      assert.equal(
        /\.toISOString\s*\(/.test(codeOnly),
        false,
        `${fileName} must not call .toISOString()`
      );
    }
  });
});
