import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MESSAGE_TYPES,
  PREOP_CARE_DEFAULT_DATE_OFFSET,
  PREOP_CARE_LEVEL_ID,
  PREOP_CARE_PROGRESS_BY_CASE,
  PREOP_DATE_MAX_OFFSET,
  PREOP_DRUG_ACTIVE_REFUND_STATES,
  PREOP_DRUG_ORDER_TYPE,
  PREOP_ENEMA_FALLBACK_ID,
  PREOP_ENEMA_SERVICE_CODE,
  PREOP_FALLBACK_PHARMACY_ID,
  PREOP_MEAL_DEFAULT_DATE_OFFSET,
  PREOP_MEAL_FALLBACK_ID,
  PREOP_MEAL_PROGRESS_TEXT,
  PREOP_MEAL_SERVICE_CODE,
  PREOP_MEAL_TYPE_ID,
  PREOP_ORDER_SET_ID,
  PREOP_PHARMACY_CODE,
  PREOP_SERVICE_ACTIVE_REFUND_STATES,
  PREOP_STAGES,
  PREOP_TREATMENT_SHEET_TYPE,
  STORAGE_KEYS,
  TEMPLATE_CASES,
  TREATMENT_SHEET_FORM_CODE,
  TREATMENT_SHEET_PHIEU_IN_QUERY,
  TREATMENT_SHEET_REPORT_CODE,
  TREATMENT_SHEET_REPORT_ID,
} from "../src/shared/constants.js";
import {
  buildDeptHeadAgreePatchPayload,
  buildDrugSttHienThiPayload,
  buildEnemaCreatePayload,
  buildEnemaTinhTienPayload,
  buildMealCreatePayload,
  buildMealTinhTienPayload,
  buildMedicineCreatePayload,
  buildMedicineInteractionPayload,
  buildMedicineTinhTienPayload,
  buildP088PreSignPatchPayload,
  buildP088TrinhKyPayload,
  buildPreopDateOptions,
  buildPreopSessionKey,
  buildTreatmentSheetCreatePayload,
  composePreopLiveTimestamp,
  composePreopMealTimestamps,
  createDefaultPreopSessionState,
  extractHisBatchItemError,
  extractIsoDatePrefix,
  extractP088SignStatus,
  hasExistingEnemaOrder,
  hasExistingMealOrder,
  isDeptHeadAgreed,
  mergeP088PatchedSheet,
  normalizeDateOffset,
  partitionOrderSet21605Items,
  resolvePreferredPaymentTypeId,
  resolveSelectedDateKey,
  sanitizePreopSessionState,
  selectEnemaServiceItem,
  selectInpatientPharmacy,
  selectLatestTreatmentSheet,
  selectLatestVitalSigns,
  selectPreferredPaymentType,
  selectPreopMealServiceItem,
  selectTreatmentSheetP088Entry,
  selectWardExecutionRoom,
  validatePreopStageTransition,
} from "../src/shared/preop-domain.js";
import { computePreopPanelDisplay } from "../src/shared/ui-helpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

describe("v5.6 Phase 01: Pre-Op Domain, Local Date/Time Helpers & Stepper View-Model", () => {
  it("1. verifies constants, extractIsoDatePrefix, buildPreopDateOptions, composePreopLiveTimestamp, and composePreopMealTimestamps across GMT+7 midnight and year-end rollover", () => {
    assert.equal(Object.isFrozen(PREOP_STAGES), true);
    assert.deepEqual(PREOP_STAGES, {
      IDLE: "IDLE",
      CARE_CREATED: "CARE_CREATED",
      ENEMA_ORDERED: "ENEMA_ORDERED",
      COMPLETED: "COMPLETED",
    });
    assert.equal(Object.isFrozen(PREOP_CARE_PROGRESS_BY_CASE), true);
    assert.equal(
      PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.LUNG],
      "BỆNH NHÂN CÓ LỊCH MỔ, NHỊN ĂN, VỆ SINH THÂN THỂ. 01 ÁO NẸP CỘT SỐNG THẮT LƯNG CỨNG."
    );
    assert.equal(
      PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.CO],
      "BỆNH NHÂN CÓ LỊCH MỔ, NHỊN ĂN, VỆ SINH THÂN THỂ. 01 COLIER CỔ"
    );
    assert.equal(PREOP_MEAL_PROGRESS_TEXT, "suất ăn");
    assert.equal(PREOP_CARE_LEVEL_ID, 2);
    assert.equal(PREOP_TREATMENT_SHEET_TYPE, 10);
    assert.equal(PREOP_ENEMA_SERVICE_CODE, "09090090");
    assert.equal(PREOP_ENEMA_FALLBACK_ID, 17891);
    assert.equal(PREOP_ORDER_SET_ID, 21605);
    assert.equal(PREOP_PHARMACY_CODE, "KL");
    assert.equal(PREOP_FALLBACK_PHARMACY_ID, 402);
    assert.equal(PREOP_DRUG_ORDER_TYPE, 20);
    assert.equal(PREOP_DRUG_ACTIVE_REFUND_STATES, "0,10,20");
    assert.equal(PREOP_SERVICE_ACTIVE_REFUND_STATES, "0,10,20,40,42");
    assert.equal(PREOP_MEAL_SERVICE_CODE, "PT00.Trưa");
    assert.equal(PREOP_MEAL_FALLBACK_ID, 25236);
    assert.equal(PREOP_MEAL_TYPE_ID, 2);
    assert.equal(TREATMENT_SHEET_FORM_CODE, "P088");
    assert.equal(TREATMENT_SHEET_REPORT_CODE, "EMR_BA077");
    assert.equal(TREATMENT_SHEET_REPORT_ID, 369);
    assert.equal(
      TREATMENT_SHEET_PHIEU_IN_QUERY,
      "maManHinh=007&maViTri=00701&dsChiDinhTuLoaiDichVu=210"
    );
    assert.equal(PREOP_DATE_MAX_OFFSET, 5);
    assert.equal(PREOP_CARE_DEFAULT_DATE_OFFSET, 0);
    assert.equal(PREOP_MEAL_DEFAULT_DATE_OFFSET, 1);
    assert.equal(STORAGE_KEYS.PREOP_PIPELINE_PREFIX, "hisPreopPipeline::");
    assert.equal(MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE, "GET_PREOP_PIPELINE_STATE");
    assert.equal(MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2, "RUN_PREOP_CARE_LEVEL2");
    assert.equal(MESSAGE_TYPES.RUN_PREOP_ENEMA, "RUN_PREOP_ENEMA");
    assert.equal(MESSAGE_TYPES.RUN_PREOP_MEDICINE, "RUN_PREOP_MEDICINE");
    assert.equal(MESSAGE_TYPES.RUN_PREOP_MEAL, "RUN_PREOP_MEAL");
    assert.equal(MESSAGE_TYPES.PREOP_PIPELINE_UPDATED, "PREOP_PIPELINE_UPDATED");

    // extractIsoDatePrefix preserves YYYY-MM-DD without UTC rollback
    assert.equal(extractIsoDatePrefix("1963-10-25T00:00:00+07:00"), "1963-10-25");
    assert.equal(extractIsoDatePrefix("2026-12-03T00:13:02+07:00"), "2026-12-03");
    assert.equal(extractIsoDatePrefix("2026-02-30T10:00:00+07:00"), null);
    assert.equal(extractIsoDatePrefix(""), null);
    assert.equal(extractIsoDatePrefix(null), null);

    // normalizeDateOffset bounds checking
    assert.equal(normalizeDateOffset(0, 1), 0);
    assert.equal(normalizeDateOffset("5", 0), 5);
    assert.equal(normalizeDateOffset(6, 1), 1);
    assert.equal(normalizeDateOffset(-1, 0), 0);
    assert.equal(normalizeDateOffset(1.5, 0), 0);
    assert.equal(normalizeDateOffset("abc", 2), 2);

    // Year-end rollover & early-morning GMT+7 local time (00:15:00 local)
    const yearEndEarlyMorning = new Date(2026, 11, 31, 0, 15, 9);
    const options = buildPreopDateOptions(yearEndEarlyMorning);
    assert.equal(options.length, 6);
    assert.deepEqual(options[0], {
      offset: 0,
      dateKey: "2026-12-31",
      displayDate: "31/12/2026",
      label: "Hôm nay (31/12/2026)",
    });
    assert.deepEqual(options[1], {
      offset: 1,
      dateKey: "2027-01-01",
      displayDate: "01/01/2027",
      label: "Ngày mai (01/01/2027)",
    });
    assert.deepEqual(options[2], {
      offset: 2,
      dateKey: "2027-01-02",
      displayDate: "02/01/2027",
      label: "+2 ngày (02/01/2027)",
    });
    assert.equal(options[5].dateKey, "2027-01-05");

    assert.equal(resolveSelectedDateKey(0, yearEndEarlyMorning), "2026-12-31");
    assert.equal(resolveSelectedDateKey("2", yearEndEarlyMorning), "2027-01-02");
    assert.equal(resolveSelectedDateKey("2027-01-04", yearEndEarlyMorning), "2027-01-04");
    assert.equal(resolveSelectedDateKey("2026-02-30", yearEndEarlyMorning, 1), "2027-01-01");

    // composePreopLiveTimestamp & composePreopMealTimestamps never shift backward to UTC yesterday
    assert.equal(composePreopLiveTimestamp(0, yearEndEarlyMorning), "2026-12-31 00:15:09");
    assert.equal(
      composePreopLiveTimestamp("2027-01-02", yearEndEarlyMorning),
      "2027-01-02 00:15:09"
    );
    assert.deepEqual(composePreopMealTimestamps(1, yearEndEarlyMorning), {
      dateKey: "2027-01-01",
      sheetTimestamp: "2027-01-01 06:00:00",
      executionIsoTimestamp: "2027-01-01T06:00:00+07:00",
    });
    assert.deepEqual(composePreopMealTimestamps("2027-01-03", yearEndEarlyMorning), {
      dateKey: "2027-01-03",
      sheetTimestamp: "2027-01-03 06:00:00",
      executionIsoTimestamp: "2027-01-03T06:00:00+07:00",
    });
  });

  it("2. verifies session key/sanitization (pendingMealsByDate pruning + self-healing) and validatePreopStageTransition across all stages x actions", () => {
    assert.equal(
      buildPreopSessionKey("https://his.vduh.org/", 597314, 11152),
      "hisPreopPipeline::vduh-his::597314::11152"
    );
    assert.equal(
      buildPreopSessionKey("https://custom-his.example/", 597314, 11152),
      "hisPreopPipeline::https://custom-his.example::597314::11152"
    );

    assert.deepEqual(createDefaultPreopSessionState(), {
      stage: PREOP_STAGES.IDLE,
      toDieuTriId: null,
      thoiGianYLenh: null,
      templateCase: TEMPLATE_CASES.LUNG,
      mealOrderedDates: [],
      pendingMealsByDate: {},
      updatedAt: null,
    });

    // Corrupt stage without valid positive toDieuTriId self-heals to IDLE
    const healedCare = sanitizePreopSessionState({
      stage: PREOP_STAGES.CARE_CREATED,
      toDieuTriId: 0,
      thoiGianYLenh: "2026-12-03 19:35:56",
      templateCase: TEMPLATE_CASES.CO,
    });
    assert.equal(healedCare.stage, PREOP_STAGES.IDLE);
    assert.equal(healedCare.toDieuTriId, null);
    assert.equal(healedCare.thoiGianYLenh, null);
    assert.equal(healedCare.templateCase, TEMPLATE_CASES.CO);

    const healedEnema = sanitizePreopSessionState({
      stage: PREOP_STAGES.ENEMA_ORDERED,
      toDieuTriId: "invalid",
    });
    assert.equal(healedEnema.stage, PREOP_STAGES.IDLE);
    assert.equal(healedEnema.toDieuTriId, null);

    // pendingMealsByDate sanitization, mealOrderedDates deduplication, and unsafe key filtering
    const dirtyPending = Object.create(null);
    dirtyPending["2026-12-04"] = { toDieuTriId: 1281923, thoiGianYLenh: "2026-12-04 06:00:00", mealOrdered: true };
    dirtyPending["2026-12-05"] = { toDieuTriId: "1281924", thoiGianYLenh: "2026-12-05 06:00:00", mealOrdered: 0 };
    dirtyPending["2026-02-31"] = { toDieuTriId: 999, mealOrdered: false };
    dirtyPending["2026-12-06"] = { toDieuTriId: -5, mealOrdered: false };
    Object.defineProperty(dirtyPending, "__proto__", {
      value: { toDieuTriId: 777, mealOrdered: false },
      enumerable: true,
    });

    const sanitized = sanitizePreopSessionState({
      stage: PREOP_STAGES.CARE_CREATED,
      toDieuTriId: "1281905",
      thoiGianYLenh: "2026-12-03 19:44:08",
      templateCase: "unknown",
      mealOrderedDates: ["2026-12-04", "2026-12-04", "bad-date", 123],
      pendingMealsByDate: dirtyPending,
      updatedAt: 1796300000000,
    });
    assert.equal(sanitized.stage, PREOP_STAGES.CARE_CREATED);
    assert.equal(sanitized.toDieuTriId, 1281905);
    assert.equal(sanitized.templateCase, TEMPLATE_CASES.LUNG);
    assert.deepEqual(sanitized.mealOrderedDates, ["2026-12-04"]);
    assert.deepEqual(sanitized.pendingMealsByDate, {
      "2026-12-05": {
        toDieuTriId: 1281924,
        thoiGianYLenh: "2026-12-05 06:00:00",
        mealOrdered: false,
      },
    });

    // Matrix: PREOP_STAGES x actions
    const idle = { stage: PREOP_STAGES.IDLE };
    assert.equal(validatePreopStageTransition(idle, "care").valid, true);
    assert.equal(validatePreopStageTransition(idle, "enema").valid, false);
    assert.equal(validatePreopStageTransition(idle, "enema").code, "STAGE_VIOLATION");
    assert.equal(validatePreopStageTransition(idle, "medicine").valid, false);
    assert.equal(validatePreopStageTransition(idle, "medicine").code, "STAGE_VIOLATION");
    assert.equal(validatePreopStageTransition(idle, "meal").valid, true);

    const careCreated = { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 1281905 };
    assert.equal(validatePreopStageTransition(careCreated, "care").valid, false);
    assert.equal(validatePreopStageTransition(careCreated, "enema").valid, true);
    assert.equal(validatePreopStageTransition(careCreated, "medicine").valid, false);
    assert.equal(validatePreopStageTransition(careCreated, "meal").valid, true);

    const enemaOrdered = { stage: PREOP_STAGES.ENEMA_ORDERED, toDieuTriId: 1281905 };
    assert.equal(validatePreopStageTransition(enemaOrdered, "care").valid, false);
    assert.equal(validatePreopStageTransition(enemaOrdered, "enema").valid, false);
    assert.equal(validatePreopStageTransition(enemaOrdered, "medicine").valid, true);
    assert.equal(validatePreopStageTransition(enemaOrdered, "meal").valid, true);

    const completed = { stage: PREOP_STAGES.COMPLETED, toDieuTriId: 1281905 };
    assert.equal(validatePreopStageTransition(completed, "care").valid, false);
    assert.equal(validatePreopStageTransition(completed, "enema").valid, false);
    assert.equal(validatePreopStageTransition(completed, "medicine").valid, false);
    assert.equal(validatePreopStageTransition(completed, "meal").valid, true);

    assert.equal(validatePreopStageTransition(idle, "unknown").code, "INVALID_ACTION");
  });

  it("3. verifies HIS selectors and payload builders for Care, Enema, Medicine 21605, Meal PT00.Trưa, and P088 signing", () => {
    // Unsorted vitals where index 1 is newer than index 0 (matches real capture)
    const vitals = [
      { id: 3381334, thoiGianThucHien: "2026-12-03T10:24:08+07:00", mach: 78 },
      { id: 3380660, thoiGianThucHien: "2026-12-04T06:00:23+07:00", mach: 80 },
      { id: 3380541, thoiGianThucHien: "2026-12-03T14:54:23+07:00", mach: 76 },
    ];
    assert.equal(selectLatestVitalSigns(vitals).id, 3380660);

    const sheets = [
      { id: 1277438, thoiGianYLenh: "2026-12-03T00:43:19+07:00" },
      { id: 1278958, thoiGianYLenh: "2026-12-03T09:27:39+07:00" },
      { id: 1278818, thoiGianYLenh: "2026-12-03T09:27:39+07:00" },
    ];
    assert.equal(selectLatestTreatmentSheet(sheets).id, 1278958);

    // Treatment sheet create payload: latestSheet present (Mổ cổ) vs noiTruDetail fallback (Mổ lưng)
    const noiTruDetail = {
      khoaNbId: 180,
      maKhoaNb: "B015",
      loaiDoiTuongId: 104,
      dsCdChinh: [{ id: 8606, ma: "S12.90", ten: "Gãy cổ, phần không xác định, gãy kín" }],
      dsCdKemTheo: [{ id: 15528, ma: "V27.1", ten: "Người đi xe máy 2 bánh bị thương" }],
    };
    const careNeckPayload = buildTreatmentSheetCreatePayload({
      patientId: 597314,
      signerNhanVienId: 11152,
      thoiGianYLenh: "2026-12-03 19:35:56",
      dienBienBenh: PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.CO],
      noiTruDetail,
      latestVitalSigns: selectLatestVitalSigns(vitals),
      latestSheet: {
        khoaChiDinhId: 180,
        moTa: "S12.90 - Gãy cổ.../ V27.1 - Người đi xe máy...",
        dsCdChinh: noiTruDetail.dsCdChinh,
        dsCdKemTheo: noiTruDetail.dsCdKemTheo,
      },
    });
    assert.equal(careNeckPayload.nbDotDieuTriId, "597314");
    assert.equal(careNeckPayload.loai, 10);
    assert.equal(careNeckPayload.cheDoChamSocId, 2);
    assert.equal(careNeckPayload.theoDoiDacBiet, false);
    assert.equal(careNeckPayload.bacSiDieuTriId, 11152);
    assert.equal(careNeckPayload.bacSiTrucId, 11152);
    assert.equal(careNeckPayload.khoaChiDinhId, 180);
    assert.equal(careNeckPayload.thongTinChiSoSong.id, 3380660);
    assert.deepEqual(careNeckPayload.dsMoTaChinh, [
      {
        id: 8606,
        maChanDoan: "S12.90",
        tenChanDoan: "Gãy cổ, phần không xác định, gãy kín",
        defaultTenChanDoan: "Gãy cổ, phần không xác định, gãy kín",
      },
    ]);
    assert.deepEqual(careNeckPayload.moTaChanDoan.dsCdKemTheo, [
      {
        id: 15528,
        maChanDoan: "V27.1",
        tenChanDoan: "Người đi xe máy 2 bánh bị thương",
        defaultTenChanDoan: "Người đi xe máy 2 bánh bị thương",
      },
    ]);

    // Newly admitted patient fallback (no latestSheet)
    const careLungFallback = buildTreatmentSheetCreatePayload({
      patientId: 597314,
      signerNhanVienId: 11152,
      thoiGianYLenh: "2026-12-03 19:41:15",
      dienBienBenh: PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.LUNG],
      noiTruDetail,
      latestVitalSigns: null,
      latestSheet: null,
    });
    assert.equal(careLungFallback.khoaChiDinhId, 180);
    assert.equal(careLungFallback.thongTinChiSoSong, null);
    assert.deepEqual(careLungFallback.dsCdChinhId, [8606]);
    assert.deepEqual(careLungFallback.dsCdKemTheoId, [15528]);
    assert.equal(
      careLungFallback.moTa,
      "S12.90 - Gãy cổ, phần không xác định, gãy kín/ V27.1 - Người đi xe máy 2 bánh bị thương"
    );
    assert.equal(
      careLungFallback.dienBienBenh,
      PREOP_CARE_PROGRESS_BY_CASE[TEMPLATE_CASES.LUNG]
    );

    // extractHisBatchItemError
    assert.equal(extractHisBatchItemError({ code: 0, data: [{ code: 0 }] }), null);
    assert.deepEqual(
      extractHisBatchItemError({
        code: 0,
        data: [{ code: 7902, message: "Thiếu thông tin phòng thực hiện" }],
      }),
      { code: 7902, message: "Thiếu thông tin phòng thực hiện" }
    );

    // Enema selectors & payloads
    const enemaService = selectEnemaServiceItem([
      { dichVuId: 99999, ma: "OTHER" },
      {
        dichVuId: 17891,
        ma: "09090090",
        ten: "Thụt tháo",
        loaiDichVu: 40,
        maNhomDichVuCap1: "TT",
        phanLoaiPtTt: 30,
        dsPhongThucHien: [
          { ma: "B14.TTPT", phongId: 2716 },
          { ma: "B015.TTPT", phongId: 2706 },
        ],
        dsLoaiHinhThanhToan: [
          { id: "2401-73982", loaiDoiTuongId: 104, loaiHinhThanhToanId: 1, uuTien: 1 },
          { id: "2407-93852", loaiDoiTuongId: 104, loaiHinhThanhToanId: 2, uuTien: 50 },
        ],
      },
    ]);
    assert.equal(enemaService.dichVuId, 17891);
    assert.equal(
      selectWardExecutionRoom(enemaService.dsPhongThucHien, "B015").phongId,
      2706
    );
    assert.equal(
      selectWardExecutionRoom(enemaService.dsPhongThucHien, "UNKNOWN").phongId,
      2716
    );
    const preferredPayment = selectPreferredPaymentType(enemaService.dsLoaiHinhThanhToan, 104);
    assert.equal(preferredPayment.loaiHinhThanhToanId, 2);
    assert.equal(resolvePreferredPaymentTypeId(preferredPayment), 2);
    assert.equal(resolvePreferredPaymentTypeId({ id: 2, loaiDoiTuongId: 104 }), 2);
    assert.equal(resolvePreferredPaymentTypeId({ id: "2407-93852", loaiDoiTuongId: 104 }), null);
    assert.equal(hasExistingEnemaOrder([{ maDichVu: "09090090", dichVuId: 17891 }]), true);
    assert.equal(hasExistingEnemaOrder([{ maDichVu: "OTHER", dichVuId: 1 }]), false);

    const enemaTinhTien = buildEnemaTinhTienPayload({
      patientId: "597314",
      toDieuTriId: "1281905",
      khoaChiDinhId: 180,
      thoiGianThucHien: "2026-12-03 19:44:08",
      serviceItem: enemaService,
      phongThucHienId: 2706,
      loaiHinhThanhToanId: 2,
    });
    assert.equal(enemaTinhTien[0].nbDotDieuTriId, 597314);
    assert.equal(enemaTinhTien[0].nbDichVu.chiDinhTuDichVuId, 1281905);
    assert.equal(enemaTinhTien[0].nbDichVu.loaiHinhThanhToanId, 2);
    assert.equal(enemaTinhTien[0].nbDvKyThuat.phongThucHienId, 2706);

    const sanitizedInvalidPayment = buildEnemaTinhTienPayload({
      patientId: "597314",
      toDieuTriId: "1281905",
      khoaChiDinhId: 180,
      thoiGianThucHien: "2026-12-03 19:44:08",
      serviceItem: enemaService,
      phongThucHienId: 2706,
      loaiHinhThanhToanId: "2407-93852",
    });
    assert.equal(sanitizedInvalidPayment[0].nbDichVu.loaiHinhThanhToanId, null);

    const enemaCreate = buildEnemaCreatePayload({
      patientId: "597314",
      toDieuTriId: "1281905",
      khoaChiDinhId: 180,
      thoiGianThucHien: "2026-12-03 19:44:08",
      serviceItem: enemaService,
      tinhTienItem: { nbDichVu: { giaBaoHiem: 96100, giaKhongBaoHiem: 96100, loaiHinhThanhToanId: 2 } },
      phongThucHienId: 2706,
      loaiHinhThanhToanId: 2,
      quayTiepDonId: 193,
    });
    assert.equal(enemaCreate[0].nbDichVu.giaBaoHiem, 96100);
    assert.equal(enemaCreate[0].nbDichVu.giaKhongBaoHiem, 96100);
    assert.equal(enemaCreate[0].nbDichVu.loaiHinhThanhToanId, 2);
    assert.equal(enemaCreate[0].nbDichVu.thanhTien, 0);
    assert.equal(enemaCreate[0].nguoiThucHienId, null);
    assert.equal(enemaCreate[0].nbDvKyThuat.quayTiepDonId, 193);
    assert.deepEqual(enemaCreate[0].nbChanDoan, { cdSoBo: "" });
    assert.equal(enemaCreate[0].thoiGianThucHien, "2026-12-03 19:44:08");

    // Medicine 21605
    const pharmacy = selectInpatientPharmacy([
      { id: 305, ma: "LS27.02" },
      { id: 402, ma: "KL" },
    ]);
    assert.equal(pharmacy.id, 402);

    const agatop = {
      dichVuId: 46161,
      ma: "26.13124.4",
      ten: "Agatop - 133ml",
      loaiDichVu: 90,
      loaiDonThuoc: 10,
      soLan1Ngay: 1,
      soLuong1Lan: 1,
      soLuongChiDinh: 1,
      soLuongKhaDung: 0,
    };
    const seduxen = {
      dichVuId: 46074,
      ma: "26.11021.1",
      ten: "Seduxen - 5mg",
      loaiDichVu: 90,
      loaiDonThuoc: 30,
      soLan1Ngay: 1,
      soLuong1Lan: 2,
      soLuongChiDinh: 2,
      soLuongKhaDung: 4257,
    };

    const partial = partitionOrderSet21605Items([agatop, seduxen], []);
    assert.equal(partial.alreadyOrdered.length, 0);
    assert.equal(partial.outOfStock.length, 1);
    assert.equal(partial.outOfStock[0].dichVuId, 46161);
    assert.equal(partial.toOrder.length, 1);
    assert.equal(partial.toOrder[0].dichVuId, 46074);
    assert.equal(partial.toOrder[0].cachDung, "Ngày 1 lần");

    const allOos = partitionOrderSet21605Items(
      [agatop, { ...seduxen, soLuongKhaDung: 1 }],
      []
    );
    assert.equal(allOos.toOrder.length, 0);
    assert.equal(allOos.outOfStock.length, 2);

    const withDuplicate = partitionOrderSet21605Items(
      [{ ...agatop, soLuongKhaDung: 5 }, seduxen],
      [{ dichVuId: 46074, maDichVu: "26.11021.1" }]
    );
    assert.equal(withDuplicate.alreadyOrdered.length, 1);
    assert.equal(withDuplicate.toOrder.length, 1);
    assert.equal(withDuplicate.toOrder[0].dichVuId, 46161);

    const fullStock = partitionOrderSet21605Items(
      [{ ...agatop, soLuongKhaDung: 10 }, seduxen],
      []
    );
    assert.equal(fullStock.toOrder.length, 2);

    const medCtx = { patientId: "597314", toDieuTriId: "1281905", khoaChiDinhId: 180, khoId: 402 };
    const medTinhTien = buildMedicineTinhTienPayload(fullStock.toOrder, medCtx);
    const medInteract = buildMedicineInteractionPayload(fullStock.toOrder, medCtx);
    const medCreate = buildMedicineCreatePayload(fullStock.toOrder, medCtx);
    assert.equal(medTinhTien.length, 2);
    assert.equal(medInteract[0]._dichVuId, 46161);
    assert.equal(medInteract[1]._dichVuId, 46074);
    assert.equal(medInteract[0].loaiDonThuoc, 20);
    assert.equal(medInteract[1].loaiDonThuoc, 20);
    assert.equal(medCreate[0].loaiDonThuoc, 20);
    assert.equal(medCreate[1].loaiDonThuoc, 20);
    assert.equal("_dichVuId" in medCreate[0], false);

    assert.equal(isDeptHeadAgreed({ yKienTruongKhoa: "Đồng ý" }), true);
    assert.equal(isDeptHeadAgreed({ YKienTruongKhoa: "Đồng ý" }), true);
    assert.equal(isDeptHeadAgreed({ yKienTruongKhoa: null }), false);

    const agreePatch = buildDeptHeadAgreePatchPayload(
      { id: 1281905, nbDotDieuTriId: "597314", dsCdChinh: noiTruDetail.dsCdChinh },
      [{ ma: "P088" }]
    );
    assert.equal(agreePatch.yKienTruongKhoa, "Đồng ý");
    assert.equal(agreePatch.nbDotDieuTriId, 597314);
    assert.equal(agreePatch.listPhieu.length, 1);

    // Meal PT00.Trưa
    const mealService = selectPreopMealServiceItem([
      { dichVuId: 25235, ma: "PT00.Sáng", dsLoaiBuaAnId: [1] },
      {
        dichVuId: 25236,
        ma: "PT00.Trưa",
        ten: "PT00.Trưa:Chế độ tiền phẫu thuật và chế độ khởi động ruột",
        dsLoaiBuaAnId: [2],
      },
    ]);
    assert.equal(mealService.dichVuId, 25236);
    assert.equal(mealService.loaiBuaAnId, 2);
    assert.equal(hasExistingMealOrder([{ dichVuId: 25236, maDichVu: "PT00.Trưa", loaiBuaAnId: 2 }]), true);
    assert.equal(hasExistingMealOrder([{ dichVuId: 999, maDichVu: "OTHER", loaiBuaAnId: 1 }]), false);

    const mealTinhTien = buildMealTinhTienPayload({
      patientId: "597314",
      toDieuTriId: "1281923",
      khoaChiDinhId: 180,
      serviceItem: mealService,
    });
    assert.equal(mealTinhTien[0].loaiBuaAnId, 2);
    assert.equal(mealTinhTien[0].nbDichVu.dichVuId, 25236);

    const mealCreate = buildMealCreatePayload({
      patientId: "597314",
      toDieuTriId: "1281923",
      khoaChiDinhId: 180,
      serviceItem: mealService,
      thoiGianThucHien: "2026-12-04T06:00:00+07:00",
    });
    assert.equal(mealCreate[0].loaiBuaAnId, 2);
    assert.equal(mealCreate[0].loaiChiDinh, 0);
    assert.equal(mealCreate[0].nbDichVu.soLuong, 1);
    assert.equal(mealCreate[0].nbDichVu.thoiGianThucHien, "2026-12-04T06:00:00+07:00");

    // P088 selector, status (0 vs 10 vs 60), and payloads
    const phieuInSample = {
      data: [
        {
          ma: "P088",
          maBaoCao: "EMR_BA077",
          baoCaoId: 369,
          dsSoPhieu: [
            { soPhieu: "1281905", trangThai: 0 },
            {
              soPhieu: "1281923",
              trangThai: 10,
              lichSuKyId: 3420379,
              dsChuKy: [{ id: 3420379, tenNguoiKy: "Lê Văn Bình" }],
            },
            {
              soPhieu: "1278818",
              trangThai: 60,
              lichSuKyId: 3397057,
              dsChuKy: [{ id: 3397057, tenNguoiKy: "Bác sĩ Kiểm thử" }],
            },
          ],
        },
      ],
    };
    assert.equal(selectTreatmentSheetP088Entry(phieuInSample, 1281905).trangThai, 0);
    assert.equal(extractP088SignStatus(phieuInSample, 1281905).signed, false);
    assert.equal(extractP088SignStatus(phieuInSample, 1281923).signed, true);
    assert.equal(extractP088SignStatus(phieuInSample, 1281923).signerName, "Lê Văn Bình");
    assert.equal(extractP088SignStatus(phieuInSample, 1278818).signed, true);
    assert.equal(extractP088SignStatus(phieuInSample, 9999999).exists, false);

    const editorData = {
      id: 597314,
      dsToDieuTri: [
        {
          id: 1281905,
          moTa: "S12.90 - Gãy cổ",
          trangThai: 10,
          yKienTruongKhoa: null,
          dsThuoc: [{ id: 20563939, sttHienThi: null, thuocChiDinhNgoai: false }],
        },
      ],
    };
    const patchedSheet = buildP088PreSignPatchPayload(editorData, { forceDeptHeadAgree: true });
    assert.equal(patchedSheet.yKienTruongKhoa, "Đồng ý");
    assert.equal(patchedSheet.YKienTruongKhoa, "Đồng ý");
    assert.equal(patchedSheet.yKienTruongKhoaTruocKy, "Đồng ý");
    assert.equal(patchedSheet.moTaToDieuTri, "S12.90 - Gãy cổ");
    assert.equal(patchedSheet.trangThaiTruocKy, 10);
    assert.deepEqual(patchedSheet.sttHienThi, [
      { id: 20563939, sttHienThi: null, thuocChiDinhNgoai: false },
    ]);

    assert.deepEqual(buildDrugSttHienThiPayload(patchedSheet.dsThuoc), [
      { id: 20563939, sttHienThi: null },
    ]);

    const trinhKy = buildP088TrinhKyPayload({
      patientId: 597314,
      toDieuTriId: 1281905,
      signerNhanVienId: 11152,
      editorData,
      patchedSheet,
    });
    assert.equal(trinhKy.baoCaoId, 369);
    assert.equal(trinhKy.soPhieu, "1281905");
    assert.equal(trinhKy.nbDotDieuTriId, "597314");
    assert.equal(trinhKy.khoaChiDinhId, null);
    assert.equal(trinhKy.khoaThucHienId, null);
    assert.equal(trinhKy.chuKySo, 1);
    assert.equal(trinhKy.viTri, 1);
    assert.equal(trinhKy.nguoiKyId, 11152);
    assert.deepEqual(trinhKy.duLieu.duLieu1, { thanhTien: null });
    assert.equal(trinhKy.duLieu.dsToDieuTri[0].yKienTruongKhoa, "Đồng ý");

    // Non-destructive merge when PATCH /nb-to-dieu-tri returns a bare CRUD entity
    const richPatchItem = buildP088PreSignPatchPayload(
      {
        id: 597314,
        dsToDieuTri: [
          {
            id: 1281905,
            moTa: "S12.90 - Gãy cổ",
            trangThai: 10,
            tenCheDoChamSoc: "Chế độ CS Cấp II",
            tenBacSiDieuTri: "Bác sĩ Kiểm thử",
            soHieuGiuong: "C15 (H055)",
            moTaChanDoan: { dsCdChinh: [{ id: 8606 }] },
            dsThuoc: [
              { id: 20629993, dichVuId: 46074, sttHienThi: 1, thuocChiDinhNgoai: false },
              { id: 20629994, dichVuId: 46119, sttHienThi: 2, thuocChiDinhNgoai: false },
            ],
            dsPtTt: [{ id: 9901, tenDichVu: "Thụt tháo" }],
            dsSuatAn: [],
          },
        ],
      },
      { forceDeptHeadAgree: true }
    );
    const bareCrudResponse = {
      id: 1281905,
      trangThai: 20,
      updatedAt: "2026-12-04T13:02:06+07:00",
      tenCheDoChamSoc: null,
      YKienTruongKhoa: null,
      yKienTruongKhoa: null,
      moTaChanDoan: {},
      dsThuoc: [],
      ["__proto__"]: { polluted: true },
    };
    const mergedSheet = mergeP088PatchedSheet(richPatchItem, bareCrudResponse);
    assert.equal(mergedSheet.trangThai, 20);
    assert.equal(mergedSheet.updatedAt, "2026-12-04T13:02:06+07:00");
    assert.equal(mergedSheet.tenCheDoChamSoc, "Chế độ CS Cấp II");
    assert.equal(mergedSheet.tenBacSiDieuTri, "Bác sĩ Kiểm thử");
    assert.equal(mergedSheet.soHieuGiuong, "C15 (H055)");
    assert.equal(mergedSheet.yKienTruongKhoa, "Đồng ý");
    assert.equal(mergedSheet.YKienTruongKhoa, "Đồng ý");
    assert.deepEqual(mergedSheet.moTaChanDoan, { dsCdChinh: [{ id: 8606 }] });
    assert.equal(mergedSheet.dsThuoc.length, 2);
    assert.equal(mergedSheet.dsPtTt.length, 1);
    assert.equal(({}).polluted, undefined);
  });

  it("4. verifies computePreopPanelDisplay() across no-patient, all pipeline stages, busyAction labels, and mealOrderedDates lock", () => {
    const noPatient = computePreopPanelDisplay({ hasPatient: false });
    assert.equal(noPatient.stageBadgeText, "Chưa chọn BN");
    assert.equal(noPatient.careEnabled, false);
    assert.equal(noPatient.enemaEnabled, false);
    assert.equal(noPatient.medicineEnabled, false);
    assert.equal(noPatient.mealEnabled, false);
    assert.equal(noPatient.careToggleDisabled, true);
    assert.equal(noPatient.careDateDisabled, true);
    assert.equal(noPatient.mealDateDisabled, true);

    const idle = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.IDLE,
    });
    assert.equal(idle.stageBadgeText, "Bước 1/3: Chờ CS cấp 2");
    assert.equal(idle.careEnabled, true);
    assert.equal(idle.enemaEnabled, false);
    assert.equal(idle.medicineEnabled, false);
    assert.equal(idle.mealEnabled, true);
    assert.equal(idle.careToggleDisabled, false);
    assert.equal(idle.careDateDisabled, false);

    const careCreated = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.CARE_CREATED,
    });
    assert.equal(careCreated.stageBadgeText, "Bước 2/3: Chờ Thụt tháo");
    assert.equal(careCreated.careEnabled, false);
    assert.equal(careCreated.enemaEnabled, true);
    assert.equal(careCreated.medicineEnabled, false);
    assert.equal(careCreated.careToggleDisabled, true);
    assert.equal(careCreated.careDateDisabled, true);

    const enemaOrdered = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.ENEMA_ORDERED,
    });
    assert.equal(enemaOrdered.stageBadgeText, "Bước 3/3: Chờ Thuốc & ký");
    assert.equal(enemaOrdered.careEnabled, false);
    assert.equal(enemaOrdered.enemaEnabled, false);
    assert.equal(enemaOrdered.medicineEnabled, true);

    const completed = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.COMPLETED,
    });
    assert.equal(completed.stageBadgeText, "Đã xong 3 bước CBM");
    assert.equal(completed.stageBadgeTone, "badge-ok");
    assert.equal(completed.careEnabled, false);
    assert.equal(completed.enemaEnabled, false);
    assert.equal(completed.medicineEnabled, false);
    assert.equal(completed.mealEnabled, true);

    const busyMed = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.ENEMA_ORDERED,
      busy: true,
      busyAction: "medicine",
    });
    assert.equal(busyMed.medicineEnabled, false);
    assert.equal(busyMed.mealEnabled, false);
    assert.equal(busyMed.mealDateDisabled, true);
    assert.equal(busyMed.medicineButtonText, "Đang kê Thuốc & ký...");

    const mealDone = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.IDLE,
      selectedMealDateKey: "2026-12-04",
      mealOrderedDates: ["2026-12-04"],
    });
    assert.equal(mealDone.mealEnabled, false);
    assert.equal(mealDone.mealButtonText, "Đã đặt Suất ăn");
    assert.equal(mealDone.mealDateDisabled, false);

    const mealBusy = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.IDLE,
      busy: true,
      busyAction: "meal",
    });
    assert.equal(mealBusy.mealButtonText, "Đang đặt Suất ăn...");
  });

  it("5. verifies static purity of constants.js, preop-domain.js, and ui-helpers.js (zero chrome.*/window/document and zero .toISOString())", () => {
    for (const fileName of ["constants.js", "preop-domain.js", "ui-helpers.js"]) {
      const source = fs.readFileSync(path.join(SHARED_DIR, fileName), "utf8");
      const codeOnly = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      assert.equal(
        /\b(window|document|chrome(?!-extension:))\b/.test(codeOnly),
        false,
        `${fileName} must not contain window, document, or chrome references`
      );
      assert.equal(
        /\.toISOString\s*\(/.test(codeOnly),
        false,
        `${fileName} must not call .toISOString()`
      );
    }
  });
});
