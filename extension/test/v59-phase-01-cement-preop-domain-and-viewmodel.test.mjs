import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MESSAGE_TYPES,
  PREOP_AGATOP_DRUG_CODE,
  PREOP_AGATOP_DRUG_ID,
  PREOP_CEMENT_EXCLUDED_DRUGS,
  PREOP_DRUG_SUBSTITUTIONS,
  PREOP_MISSING_DIAGNOSIS_CODE,
  PREOP_MISSING_DIAGNOSIS_MESSAGE,
  PREOP_STAGES,
  PREOP_STIPROL_DRUG_CODE,
  PREOP_STIPROL_DRUG_ID,
} from "../src/shared/constants.js";
import {
  detectPreExistingCementEnemaDrugs,
  filterOrderSet21605ItemsForCement,
  getNeededPreopSubstitutions,
  isCementExcludedDrug,
  partitionOrderSet21605Items,
  partitionOrderSet21605ItemsForCement,
  validatePreopStageTransition,
} from "../src/shared/preop-domain.js";
import {
  computePreopPanelDisplay,
  formatPreopActionOutcome,
} from "../src/shared/ui-helpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

function createOrderSet21605Items({
  agatopStock = 10,
  seduxenStock = 4173,
  includeStiprol = false,
  stiprolStock = 200,
  extraItems = [],
} = {}) {
  const items = [
    {
      dichVuId: PREOP_AGATOP_DRUG_ID,
      ma: PREOP_AGATOP_DRUG_CODE,
      ten: "Agatop - 133ml",
      loaiDichVu: 90,
      loaiDonThuoc: 10,
      soLan1Ngay: 1,
      soLuong1Lan: 1,
      soLuongChiDinh: 1,
      soNgay: 1,
      soLuongKhaDung: agatopStock,
    },
    {
      dichVuId: 46074,
      ma: "26.11021.1",
      ten: "Seduxen - 5mg",
      loaiDichVu: 90,
      loaiDonThuoc: 30,
      soLan1Ngay: 1,
      soLuong1Lan: 2,
      soLuongChiDinh: 2,
      soNgay: 1,
      soLuongKhaDung: seduxenStock,
    },
  ];
  if (includeStiprol) {
    items.push({
      dichVuId: PREOP_STIPROL_DRUG_ID,
      ma: PREOP_STIPROL_DRUG_CODE,
      ten: "Stiprol - 6.75g/9g",
      loaiDichVu: 90,
      loaiDonThuoc: 10,
      soLan1Ngay: 1,
      soLuong1Lan: 1,
      soLuongChiDinh: 1,
      soNgay: 1,
      soLuongKhaDung: stiprolStock,
    });
  }
  return [...items, ...extraItems];
}

describe("v5.9 Phase 01: Cement Pre-Op Domain & View-Model", () => {
  it("1. verifies frozen cement constants, MESSAGE_TYPES.RUN_PREOP_CEMENT, and intact existing constants", () => {
    assert.equal(Object.isFrozen(MESSAGE_TYPES), true);
    assert.equal(MESSAGE_TYPES.RUN_PREOP_CEMENT, "RUN_PREOP_CEMENT");
    assert.equal(MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2, "RUN_PREOP_CARE_LEVEL2");
    assert.equal(MESSAGE_TYPES.RUN_PREOP_ENEMA, "RUN_PREOP_ENEMA");
    assert.equal(MESSAGE_TYPES.RUN_PREOP_MEDICINE, "RUN_PREOP_MEDICINE");
    assert.equal(MESSAGE_TYPES.RUN_PREOP_MEAL, "RUN_PREOP_MEAL");

    assert.equal(Object.isFrozen(PREOP_CEMENT_EXCLUDED_DRUGS), true);
    assert.equal(PREOP_CEMENT_EXCLUDED_DRUGS.length, 2);
    for (const entry of PREOP_CEMENT_EXCLUDED_DRUGS) {
      assert.equal(Object.isFrozen(entry), true);
    }

    assert.deepEqual(PREOP_CEMENT_EXCLUDED_DRUGS, [
      {
        dichVuId: PREOP_AGATOP_DRUG_ID,
        ma: PREOP_AGATOP_DRUG_CODE,
        ten: "Agatop - 133ml",
      },
      {
        dichVuId: PREOP_STIPROL_DRUG_ID,
        ma: PREOP_STIPROL_DRUG_CODE,
        ten: "Stiprol - 6.75g/9g",
      },
    ]);

    assert.throws(() => {
      PREOP_CEMENT_EXCLUDED_DRUGS.push({});
    }, TypeError);
    assert.throws(() => {
      PREOP_CEMENT_EXCLUDED_DRUGS[0].ten = "Tampered";
    }, TypeError);

    // Existing Stiprol substitution rule remains untouched
    assert.equal(Object.isFrozen(PREOP_DRUG_SUBSTITUTIONS), true);
    assert.equal(PREOP_DRUG_SUBSTITUTIONS[0].id, "agatop_to_stiprol");
  });

  it("2. verifies validatePreopStageTransition() matrix for cement and backward-compatible standard actions", async (t) => {
    await t.test("cement allowed on IDLE and valid CARE_CREATED", () => {
      assert.deepEqual(
        validatePreopStageTransition({ stage: PREOP_STAGES.IDLE }, "cement"),
        { valid: true, code: null, message: null }
      );
      assert.deepEqual(
        validatePreopStageTransition(
          { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 1281905 },
          "cement"
        ),
        { valid: true, code: null, message: null }
      );
      assert.deepEqual(
        validatePreopStageTransition(
          { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: "1281905" },
          "cement"
        ),
        { valid: true, code: null, message: null }
      );
      // Malformed / missing state defaults to IDLE which allows cement
      assert.deepEqual(validatePreopStageTransition(null, "cement"), {
        valid: true,
        code: null,
        message: null,
      });
      assert.deepEqual(validatePreopStageTransition(undefined, "cement"), {
        valid: true,
        code: null,
        message: null,
      });
      assert.deepEqual(validatePreopStageTransition([], "cement"), {
        valid: true,
        code: null,
        message: null,
      });
      assert.deepEqual(validatePreopStageTransition({ stage: "UNKNOWN" }, "cement"), {
        valid: true,
        code: null,
        message: null,
      });
    });

    await t.test("cement rejected with STAGE_VIOLATION on missing/corrupt CARE_CREATED toDieuTriId, ENEMA_ORDERED, and COMPLETED", () => {
      for (const badId of [null, undefined, 0, -5, "bad", ""]) {
        const res = validatePreopStageTransition(
          { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: badId },
          "cement"
        );
        assert.equal(res.valid, false);
        assert.equal(res.code, "STAGE_VIOLATION");
      }

      for (const enemaState of [
        { stage: PREOP_STAGES.ENEMA_ORDERED, toDieuTriId: 1281905 },
        { stage: PREOP_STAGES.ENEMA_ORDERED },
        { stage: PREOP_STAGES.ENEMA_ORDERED, toDieuTriId: 0 },
      ]) {
        const res = validatePreopStageTransition(enemaState, "cement");
        assert.equal(res.valid, false);
        assert.equal(res.code, "STAGE_VIOLATION");
        assert.match(res.message, /Thụt tháo/);
      }

      const completedRes = validatePreopStageTransition(
        { stage: PREOP_STAGES.COMPLETED, toDieuTriId: 1281905 },
        "cement"
      );
      assert.equal(completedRes.valid, false);
      assert.equal(completedRes.code, "STAGE_VIOLATION");
    });

    await t.test("prototype-unsafe / invalid action keys and standard 3-step regression matrix", () => {
      for (const badAction of ["__proto__", "constructor", "prototype", "unknown", null]) {
        const res = validatePreopStageTransition({ stage: PREOP_STAGES.IDLE }, badAction);
        assert.equal(res.valid, false);
        assert.equal(res.code, "INVALID_ACTION");
      }

      assert.equal(validatePreopStageTransition({ stage: PREOP_STAGES.IDLE }, "care").valid, true);
      assert.equal(validatePreopStageTransition({ stage: PREOP_STAGES.IDLE }, "enema").valid, false);
      assert.equal(
        validatePreopStageTransition(
          { stage: PREOP_STAGES.CARE_CREATED, toDieuTriId: 1281905 },
          "enema"
        ).valid,
        true
      );
      assert.equal(
        validatePreopStageTransition(
          { stage: PREOP_STAGES.ENEMA_ORDERED, toDieuTriId: 1281905 },
          "medicine"
        ).valid,
        true
      );
      assert.equal(
        validatePreopStageTransition(
          { stage: PREOP_STAGES.COMPLETED, toDieuTriId: 1281905 },
          "meal"
        ).valid,
        true
      );
    });
  });

  it("3. verifies order-set 21605 cement filtering excludes Agatop/Stiprol, retains Seduxen & future drugs, and disables Stiprol fallback", () => {
    // Direct exclusion predicate checks
    assert.equal(isCementExcludedDrug({ dichVuId: PREOP_AGATOP_DRUG_ID }), true);
    assert.equal(isCementExcludedDrug({ id: PREOP_AGATOP_DRUG_ID }), true);
    assert.equal(isCementExcludedDrug({ ma: PREOP_AGATOP_DRUG_CODE }), true);
    assert.equal(isCementExcludedDrug({ maDichVu: PREOP_AGATOP_DRUG_CODE }), true);
    assert.equal(isCementExcludedDrug({ dichVuId: PREOP_STIPROL_DRUG_ID }), true);
    assert.equal(isCementExcludedDrug({ ma: PREOP_STIPROL_DRUG_CODE }), true);
    assert.equal(isCementExcludedDrug({ dichVuId: 46074, ma: "26.11021.1" }), false);
    assert.equal(isCementExcludedDrug(null), false);

    // Filtering stock catalog with Agatop, Seduxen, Stiprol, and a future non-enema drug
    const futureDrug = {
      dichVuId: 99123,
      ma: "26.99999.1",
      ten: "Paracetamol - 500mg",
      loaiDichVu: 90,
      loaiDonThuoc: 10,
      soLan1Ngay: 2,
      soLuong1Lan: 1,
      soLuongChiDinh: 2,
      soNgay: 1,
      soLuongKhaDung: 50,
    };
    const stockWithAll = createOrderSet21605Items({
      agatopStock: 10,
      seduxenStock: 100,
      includeStiprol: true,
      stiprolStock: 200,
      extraItems: [futureDrug],
    });

    const filtered = filterOrderSet21605ItemsForCement({ data: stockWithAll });
    assert.equal(filtered.excludedItems.length, 2);
    assert.deepEqual(
      filtered.excludedItems.map((d) => d.dichVuId),
      [PREOP_AGATOP_DRUG_ID, PREOP_STIPROL_DRUG_ID]
    );
    assert.deepEqual(
      filtered.includedItems.map((d) => d.dichVuId),
      [46074, 99123]
    );

    // Partitioning: Seduxen + future drug go to toOrder, Agatop excluded
    const partitioned = partitionOrderSet21605ItemsForCement(stockWithAll, []);
    assert.equal(partitioned.alreadyOrdered.length, 0);
    assert.equal(partitioned.outOfStock.length, 0);
    assert.equal(partitioned.toOrder.length, 2);
    assert.deepEqual(
      partitioned.toOrder.map((d) => d.dichVuId),
      [46074, 99123]
    );
    assert.equal(partitioned.excludedItems.length, 2);
    assert.deepEqual(partitioned.neededSubstitutions, []);

    // Already ordered Seduxen moves to alreadyOrdered; future drug stays in toOrder
    const withExistingSeduxen = partitionOrderSet21605ItemsForCement(stockWithAll, [
      { id: 20563939, dichVuId: 46074, maDichVu: "26.11021.1" },
    ]);
    assert.equal(withExistingSeduxen.alreadyOrdered.length, 1);
    assert.equal(withExistingSeduxen.alreadyOrdered[0].dichVuId, 46074);
    assert.equal(withExistingSeduxen.toOrder.length, 1);
    assert.equal(withExistingSeduxen.toOrder[0].dichVuId, 99123);

    // Out-of-stock Agatop + out-of-stock Seduxen yields OUT_OF_STOCK_ALL shape with ZERO Stiprol substitution
    const oosCement = partitionOrderSet21605ItemsForCement(
      createOrderSet21605Items({ agatopStock: 0, seduxenStock: 0 }),
      []
    );
    assert.equal(oosCement.toOrder.length, 0);
    assert.equal(oosCement.alreadyOrdered.length, 0);
    assert.equal(oosCement.outOfStock.length, 1);
    assert.equal(oosCement.outOfStock[0].dichVuId, 46074);
    assert.equal(oosCement.excludedItems.length, 1);
    assert.deepEqual(oosCement.neededSubstitutions, []);
    assert.deepEqual(getNeededPreopSubstitutions(oosCement, []), []);

    // Standard 3-step partitionOrderSet21605Items remains unchanged (still retains Agatop & triggers Stiprol)
    const standardOos = partitionOrderSet21605Items(
      createOrderSet21605Items({ agatopStock: 0, seduxenStock: 100 }),
      []
    );
    assert.equal(standardOos.outOfStock[0].dichVuId, PREOP_AGATOP_DRUG_ID);
    assert.equal(getNeededPreopSubstitutions(standardOos, []).length, 1);

    // Prototype pollution guard & malformed inputs
    const pollutedItem = JSON.parse(
      '{"dichVuId": 46074, "ma": "26.11021.1", "soLuongKhaDung": 5, "__proto__": {"polluted": true}}'
    );
    const safeFilter = filterOrderSet21605ItemsForCement([pollutedItem, null, "bad"]);
    assert.equal(safeFilter.includedItems.length, 1);
    assert.equal(({}).polluted, undefined);
    assert.deepEqual(filterOrderSet21605ItemsForCement(null), {
      includedItems: [],
      excludedItems: [],
    });
  });

  it("4. verifies detectPreExistingCementEnemaDrugs() across all dsThuoc shapes, line-id collision guard, deduplication, and clean inputs", () => {
    // Clean / empty inputs
    assert.deepEqual(detectPreExistingCementEnemaDrugs([]), {
      hasPreExistingEnemaDrugs: false,
      detectedDrugs: [],
      warningMessage: null,
    });
    assert.deepEqual(detectPreExistingCementEnemaDrugs(null), {
      hasPreExistingEnemaDrugs: false,
      detectedDrugs: [],
      warningMessage: null,
    });
    assert.deepEqual(
      detectPreExistingCementEnemaDrugs([
        // Prescription line `id` happens to equal 46161, but dichVuId is Seduxen 46074 -> must NOT false-positive!
        { id: PREOP_AGATOP_DRUG_ID, dichVuId: 46074, maDichVu: "26.11021.1", tenDichVu: "Seduxen - 5mg" },
      ]),
      {
        hasPreExistingEnemaDrugs: false,
        detectedDrugs: [],
        warningMessage: null,
      }
    );

    // Detect Agatop via flat dichVuId / ma
    const agatopById = detectPreExistingCementEnemaDrugs([
      { id: 20629990, dichVuId: PREOP_AGATOP_DRUG_ID, tenDichVu: "Agatop - 133ml" },
    ]);
    assert.equal(agatopById.hasPreExistingEnemaDrugs, true);
    assert.deepEqual(agatopById.detectedDrugs, [
      { dichVuId: PREOP_AGATOP_DRUG_ID, ma: PREOP_AGATOP_DRUG_CODE, ten: "Agatop - 133ml" },
    ]);
    assert.match(agatopById.warningMessage, /Agatop - 133ml/);
    assert.match(agatopById.warningMessage, /kiểm tra và điều chỉnh thủ công/);

    const agatopByMa = detectPreExistingCementEnemaDrugs({
      data: [{ id: 20629991, ma: PREOP_AGATOP_DRUG_CODE }],
    });
    assert.equal(agatopByMa.hasPreExistingEnemaDrugs, true);
    assert.equal(agatopByMa.detectedDrugs[0].dichVuId, PREOP_AGATOP_DRUG_ID);

    // Detect Stiprol via nested nbDichVu.dichVuId & nbDichVu.dichVu.ma (plus duplicate Agatop deduplication)
    const nestedBoth = detectPreExistingCementEnemaDrugs({
      dsThuoc: [
        { id: 20629993, dichVuId: 46074, maDichVu: "26.11021.1", tenDichVu: "Seduxen - 5mg" },
        { id: 20629994, nbDichVu: { dichVuId: PREOP_STIPROL_DRUG_ID } },
        { id: 20629995, nbDichVu: { dichVu: { ma: PREOP_STIPROL_DRUG_CODE, ten: "Stiprol - 6.75g/9g" } } },
        { id: 20629996, maDichVu: PREOP_AGATOP_DRUG_CODE },
      ],
    });
    assert.equal(nestedBoth.hasPreExistingEnemaDrugs, true);
    assert.equal(nestedBoth.detectedDrugs.length, 2);
    assert.deepEqual(
      nestedBoth.detectedDrugs.map((d) => d.dichVuId),
      [PREOP_STIPROL_DRUG_ID, PREOP_AGATOP_DRUG_ID]
    );
    assert.match(nestedBoth.warningMessage, /Stiprol - 6\.75g\/9g/);
    assert.match(nestedBoth.warningMessage, /Agatop - 133ml/);

    // Prototype pollution safety
    const pollutedSheet = JSON.parse(
      '{"dsThuoc": [{"dichVuId": 46119, "__proto__": {"polluted": true}}], "__proto__": {"polluted": true}}'
    );
    const pollutedRes = detectPreExistingCementEnemaDrugs(pollutedSheet);
    assert.equal(pollutedRes.hasPreExistingEnemaDrugs, true);
    assert.equal(({}).polluted, undefined);
  });

  it("5. verifies computePreopPanelDisplay() cement locking, 4-button COMPLETED lock, and independent Suất ăn", () => {
    const noPatient = computePreopPanelDisplay({ hasPatient: false });
    assert.equal(noPatient.cementEnabled, false);
    assert.equal(noPatient.cementButtonText, "CBM Bơm xi măng");
    assert.equal(noPatient.careEnabled, false);
    assert.equal(noPatient.enemaEnabled, false);
    assert.equal(noPatient.medicineEnabled, false);
    assert.equal(noPatient.mealEnabled, false);

    const idle = computePreopPanelDisplay({ hasPatient: true, stage: PREOP_STAGES.IDLE });
    assert.equal(idle.cementEnabled, true);
    assert.equal(idle.careEnabled, true);
    assert.equal(idle.enemaEnabled, false);
    assert.equal(idle.medicineEnabled, false);
    assert.equal(idle.mealEnabled, true);

    const careCreated = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.CARE_CREATED,
    });
    assert.equal(careCreated.cementEnabled, true);
    assert.equal(careCreated.careEnabled, false);
    assert.equal(careCreated.enemaEnabled, true);
    assert.equal(careCreated.medicineEnabled, false);
    assert.equal(careCreated.mealEnabled, true);

    const enemaOrdered = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.ENEMA_ORDERED,
    });
    assert.equal(enemaOrdered.cementEnabled, false);
    assert.equal(enemaOrdered.careEnabled, false);
    assert.equal(enemaOrdered.enemaEnabled, false);
    assert.equal(enemaOrdered.medicineEnabled, true);
    assert.equal(enemaOrdered.mealEnabled, true);

    const completed = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.COMPLETED,
    });
    assert.equal(completed.careEnabled, false);
    assert.equal(completed.enemaEnabled, false);
    assert.equal(completed.medicineEnabled, false);
    assert.equal(completed.cementEnabled, false);
    assert.equal(completed.mealEnabled, true);

    const completedWithOrderedMeal = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.COMPLETED,
      selectedMealDateKey: "2026-12-08",
      mealOrderedDates: ["2026-12-08"],
    });
    assert.equal(completedWithOrderedMeal.cementEnabled, false);
    assert.equal(completedWithOrderedMeal.mealEnabled, false);
    assert.equal(completedWithOrderedMeal.mealButtonText, "Đã đặt Suất ăn");

    const busyCement = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.IDLE,
      busy: true,
      busyAction: "cement",
    });
    assert.equal(busyCement.cementEnabled, false);
    assert.equal(busyCement.careEnabled, false);
    assert.equal(busyCement.mealEnabled, false);
    assert.equal(busyCement.cementButtonText, "Đang chạy CBM Bơm xi măng...");

    const busyCare = computePreopPanelDisplay({
      hasPatient: true,
      stage: PREOP_STAGES.IDLE,
      busy: true,
      busyAction: "care",
    });
    assert.equal(busyCare.cementEnabled, false);
    assert.equal(busyCare.cementButtonText, "CBM Bơm xi măng");

    // Prototype-safe malformed stage falls back to IDLE
    const protoStage = computePreopPanelDisplay({ hasPatient: true, stage: "__proto__" });
    assert.equal(protoStage.stage, PREOP_STAGES.IDLE);
    assert.equal(protoStage.cementEnabled, true);
  });

  it("6. verifies formatPreopActionOutcome() for cement success, yellow warnings, errors, and prototype safety", () => {
    const cleanSuccess = formatPreopActionOutcome("cement", {
      ok: true,
      data: { toDieuTriId: 1286926 },
    });
    assert.equal(cleanSuccess.type, "success");
    assert.match(cleanSuccess.message, /CBM Bơm xi măng \(Tờ #1286926\)/);
    assert.match(cleanSuccess.message, /P088/);
    assert.match(cleanSuccess.message, /bỏ qua Thụt tháo & Agatop\/Stiprol/);
    assert.deepEqual(cleanSuccess.details, []);

    const warningOutcome = formatPreopActionOutcome("cement", {
      ok: true,
      data: { toDieuTriId: 1286926 },
      warnings: [
        "Phát hiện thuốc thụt đã kê sẵn trên tờ điều trị (Agatop - 133ml) — vui lòng kiểm tra và điều chỉnh thủ công trên HIS nếu không dùng.",
        "Đã tự lấy CĐ vào viện (M51.1) vì chưa có tờ điều trị trước đó.",
        "",
        null,
      ],
    });
    assert.equal(warningOutcome.type, "warning");
    assert.match(warningOutcome.message, /CBM Bơm xi măng \(Tờ #1286926\).*P088.*bỏ qua Thụt tháo & Agatop\/Stiprol/);
    assert.deepEqual(warningOutcome.details, [
      "Phát hiện thuốc thụt đã kê sẵn trên tờ điều trị (Agatop - 133ml) — vui lòng kiểm tra và điều chỉnh thủ công trên HIS nếu không dùng.",
      "Đã tự lấy CĐ vào viện (M51.1) vì chưa có tờ điều trị trước đó.",
    ]);

    const explicitWarningOverride = formatPreopActionOutcome("cement", {
      ok: true,
      message: "Đã hoàn tất CBM Bơm xi măng (có lưu ý lâm sàng):",
      warnings: ["Cảnh báo 1"],
    });
    assert.deepEqual(explicitWarningOverride, {
      type: "warning",
      message: "Đã hoàn tất CBM Bơm xi măng (có lưu ý lâm sàng):",
      details: ["Cảnh báo 1"],
    });

    const outOfStockErr = formatPreopActionOutcome("cement", {
      ok: false,
      code: "OUT_OF_STOCK_ALL",
      message: "Thuốc còn lại trong bộ CBM CS (Seduxen) hết tồn kho.",
    });
    assert.deepEqual(outOfStockErr, {
      type: "error",
      message: "Thuốc còn lại trong bộ CBM CS (Seduxen) hết tồn kho.",
      details: [],
    });

    const missingDiagErr = formatPreopActionOutcome("cement", {
      ok: false,
      code: PREOP_MISSING_DIAGNOSIS_CODE,
      message: PREOP_MISSING_DIAGNOSIS_MESSAGE,
    });
    assert.deepEqual(missingDiagErr, {
      type: "error",
      message: PREOP_MISSING_DIAGNOSIS_MESSAGE,
      details: [],
    });

    const authErr = formatPreopActionOutcome(
      "cement",
      { ok: false, code: "UNAUTHORIZED", message: "Phiên HIS hết hạn." },
      (msg, code) => `${msg} [${code}]`
    );
    assert.deepEqual(authErr, {
      type: "error",
      message: "Phiên HIS hết hạn. [UNAUTHORIZED]",
      details: [],
    });

    assert.deepEqual(formatPreopActionOutcome("cement", null), {
      type: "error",
      message: "Không thể thực hiện CBM Bơm xi măng.",
      details: [],
    });

    assert.deepEqual(formatPreopActionOutcome("__proto__", { ok: false }), {
      type: "error",
      message: "Thao tác chuẩn bị mổ thất bại.",
      details: [],
    });

    // Standard action messages remain intact
    assert.equal(
      formatPreopActionOutcome("care", { ok: true, data: { toDieuTriId: 1281905 } }).message,
      "Đã tạo Chăm sóc cấp 2 (Tờ #1281905) — tiếp theo: Thụt tháo."
    );
    assert.equal(
      formatPreopActionOutcome("medicine", { ok: true }).message,
      "Đã kê bộ thuốc CBM CS & ký Tờ điều trị (P088) thành công."
    );
  });

  it("7. verifies static purity of constants.js, preop-domain.js, and ui-helpers.js", () => {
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
