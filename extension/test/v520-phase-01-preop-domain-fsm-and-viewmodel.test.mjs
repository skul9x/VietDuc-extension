import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as constants from "../src/shared/constants.js";
import * as preopDomain from "../src/shared/preop-domain.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

function stripComments(sourceCode) {
  return sourceCode.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function extractStaticImportSpecifiers(sourceCode) {
  const codeOnly = stripComments(sourceCode);
  const specifiers = [];
  const staticImportRegex = /\bimport\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  let match;
  while ((match = staticImportRegex.exec(codeOnly)) !== null) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

function createOrderSet21605Items({
  agatopStock = 10,
  seduxenStock = 4173,
  includeStiprol = false,
  stiprolStock = 200,
  extraItems = [],
} = {}) {
  const items = [
    {
      dichVuId: constants.PREOP_AGATOP_DRUG_ID,
      ma: constants.PREOP_AGATOP_DRUG_CODE,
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
      dichVuId: constants.PREOP_STIPROL_DRUG_ID,
      ma: constants.PREOP_STIPROL_DRUG_CODE,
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

describe("v5.20 Phase 01: Pre-Op Domain, 2-Step FSM & View-Model Migration", () => {
  it("1. verifies constants contract: 3-key frozen PREOP_STAGES, removed technical-service symbols, and intact drug/meal constants", () => {
    assert.strictEqual(Object.isFrozen(constants.PREOP_STAGES), true);
    assert.deepStrictEqual(Object.keys(constants.PREOP_STAGES), [
      "IDLE",
      "CARE_CREATED",
      "COMPLETED",
    ]);
    assert.deepStrictEqual(constants.PREOP_STAGES, {
      IDLE: "IDLE",
      CARE_CREATED: "CARE_CREATED",
      COMPLETED: "COMPLETED",
    });
    assert.strictEqual("ENEMA_ORDERED" in constants.PREOP_STAGES, false);
    assert.throws(() => {
      constants.PREOP_STAGES.ENEMA_ORDERED = "ENEMA_ORDERED";
    }, TypeError);

    assert.strictEqual(Object.isFrozen(constants.MESSAGE_TYPES), true);
    assert.strictEqual(constants.MESSAGE_TYPES.RUN_PREOP_ENEMA, undefined);
    assert.strictEqual("RUN_PREOP_ENEMA" in constants.MESSAGE_TYPES, false);
    assert.strictEqual(constants.MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2, "RUN_PREOP_CARE_LEVEL2");
    assert.strictEqual(constants.MESSAGE_TYPES.RUN_PREOP_MEDICINE, "RUN_PREOP_MEDICINE");
    assert.strictEqual(constants.MESSAGE_TYPES.RUN_PREOP_MEAL, "RUN_PREOP_MEAL");
    assert.strictEqual(constants.MESSAGE_TYPES.RUN_PREOP_CEMENT, "RUN_PREOP_CEMENT");

    assert.strictEqual(Object.isFrozen(constants.STORAGE_KEYS), true);
    assert.strictEqual(constants.STORAGE_KEYS.RECEPTION_COUNTER_ORIGIN_PREFIX, undefined);
    assert.strictEqual("RECEPTION_COUNTER_ORIGIN_PREFIX" in constants.STORAGE_KEYS, false);

    assert.strictEqual(constants.PREOP_ENEMA_SERVICE_CODE, undefined);
    assert.strictEqual("PREOP_ENEMA_SERVICE_CODE" in constants, false);
    assert.strictEqual(constants.PREOP_ENEMA_FALLBACK_ID, undefined);
    assert.strictEqual("PREOP_ENEMA_FALLBACK_ID" in constants, false);

    // Preserved meal/order-set/drug constants
    assert.strictEqual(constants.PREOP_SERVICE_ACTIVE_REFUND_STATES, "0,10,20,40,42");
    assert.strictEqual(constants.PREOP_ORDER_SET_ID, 21605);
    assert.strictEqual(constants.PREOP_DRUG_ORDER_TYPE, 20);
    assert.strictEqual(constants.PREOP_DRUG_ACTIVE_REFUND_STATES, "0,10,20");
    assert.strictEqual(constants.PREOP_AGATOP_DRUG_ID, 46161);
    assert.strictEqual(constants.PREOP_AGATOP_DRUG_CODE, "26.13124.4");
    assert.strictEqual(constants.PREOP_STIPROL_DRUG_ID, 46119);
    assert.strictEqual(constants.PREOP_STIPROL_DRUG_CODE, "26.13062.4");
    assert.strictEqual(constants.PREOP_STIPROL_ROUTE_ID, 29);

    assert.strictEqual(Object.isFrozen(constants.PREOP_DRUG_SUBSTITUTIONS), true);
    assert.strictEqual(constants.PREOP_DRUG_SUBSTITUTIONS.length, 1);
    assert.strictEqual(Object.isFrozen(constants.PREOP_DRUG_SUBSTITUTIONS[0]), true);
    assert.strictEqual(Object.isFrozen(constants.PREOP_DRUG_SUBSTITUTIONS[0].original), true);
    assert.strictEqual(Object.isFrozen(constants.PREOP_DRUG_SUBSTITUTIONS[0].replacement), true);
    assert.strictEqual(constants.PREOP_DRUG_SUBSTITUTIONS[0].id, "agatop_to_stiprol");
    assert.deepStrictEqual(constants.PREOP_DRUG_SUBSTITUTIONS[0].original, {
      dichVuId: 46161,
      ma: "26.13124.4",
      ten: "Agatop - 133ml",
    });
    assert.deepStrictEqual(constants.PREOP_DRUG_SUBSTITUTIONS[0].replacement, {
      dichVuId: 46119,
      ma: "26.13062.4",
      ten: "Stiprol - 6.75g/9g",
      searchKeyword: "stip",
      soLuongChiDinh: 1,
      soLuong1Lan: 1,
      soLan1Ngay: 1,
      soNgay: 1,
      defaultDuongDungId: 29,
      cachDung: "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp",
      chiDinhDichVuKemTheo: true,
    });

    assert.strictEqual(Object.isFrozen(constants.PREOP_CEMENT_EXCLUDED_DRUGS), true);
    assert.deepStrictEqual(constants.PREOP_CEMENT_EXCLUDED_DRUGS, [
      { dichVuId: 46161, ma: "26.13124.4", ten: "Agatop - 133ml" },
      { dichVuId: 46119, ma: "26.13062.4", ten: "Stiprol - 6.75g/9g" },
    ]);
    for (const item of constants.PREOP_CEMENT_EXCLUDED_DRUGS) {
      assert.strictEqual(Object.isFrozen(item), true);
    }
  });

  it("2. verifies full 2-step validatePreopStageTransition() matrix including legacy ENEMA_ORDERED and prototype-unsafe actions", async (t) => {
    const actions = ["care", "enema", "medicine", "cement", "meal"];
    const cases = [
      {
        label: "IDLE",
        state: { stage: "IDLE" },
        expected: {
          care: { valid: true, code: null },
          enema: { valid: false, code: "INVALID_ACTION" },
          medicine: { valid: false, code: "STAGE_VIOLATION" },
          cement: { valid: true, code: null },
          meal: { valid: true, code: null },
        },
      },
      {
        label: "CARE_CREATED (numeric toDieuTriId)",
        state: { stage: "CARE_CREATED", toDieuTriId: 1281905 },
        expected: {
          care: { valid: false, code: "STAGE_VIOLATION" },
          enema: { valid: false, code: "INVALID_ACTION" },
          medicine: { valid: true, code: null },
          cement: { valid: true, code: null },
          meal: { valid: true, code: null },
        },
      },
      {
        label: "CARE_CREATED (string numeric toDieuTriId)",
        state: { stage: "CARE_CREATED", toDieuTriId: "1281905" },
        expected: {
          care: { valid: false, code: "STAGE_VIOLATION" },
          enema: { valid: false, code: "INVALID_ACTION" },
          medicine: { valid: true, code: null },
          cement: { valid: true, code: null },
          meal: { valid: true, code: null },
        },
      },
      ...[null, 0, -1, "bad", ""].map((badId) => ({
        label: `CARE_CREATED (invalid toDieuTriId: ${JSON.stringify(badId)})`,
        state: { stage: "CARE_CREATED", toDieuTriId: badId },
        expected: {
          care: { valid: true, code: null },
          enema: { valid: false, code: "INVALID_ACTION" },
          medicine: { valid: false, code: "STAGE_VIOLATION" },
          cement: { valid: false, code: "STAGE_VIOLATION" },
          meal: { valid: true, code: null },
        },
      })),
      {
        label: "COMPLETED",
        state: { stage: "COMPLETED", toDieuTriId: 1281905 },
        expected: {
          care: { valid: false, code: "STAGE_VIOLATION" },
          enema: { valid: false, code: "INVALID_ACTION" },
          medicine: { valid: false, code: "STAGE_VIOLATION" },
          cement: { valid: false, code: "STAGE_VIOLATION" },
          meal: { valid: true, code: null },
        },
      },
      {
        label: "legacy ENEMA_ORDERED (valid toDieuTriId)",
        state: { stage: "ENEMA_ORDERED", toDieuTriId: 1281905 },
        expected: {
          care: { valid: false, code: "STAGE_VIOLATION" },
          enema: { valid: false, code: "INVALID_ACTION" },
          medicine: { valid: true, code: null },
          cement: { valid: true, code: null },
          meal: { valid: true, code: null },
        },
      },
      ...[null, 0, undefined, "bad"].map((badId) => ({
        label: `legacy ENEMA_ORDERED (invalid toDieuTriId: ${JSON.stringify(badId)})`,
        state: { stage: "ENEMA_ORDERED", toDieuTriId: badId },
        expected: {
          care: { valid: true, code: null },
          enema: { valid: false, code: "INVALID_ACTION" },
          medicine: { valid: false, code: "STAGE_VIOLATION" },
          cement: { valid: true, code: null },
          meal: { valid: true, code: null },
        },
      })),
    ];

    await t.test("full state x action matrix", () => {
      for (const testCase of cases) {
        for (const action of actions) {
          const result = preopDomain.validatePreopStageTransition(testCase.state, action);
          const expectSpec = testCase.expected[action];
          assert.strictEqual(
            result.valid,
            expectSpec.valid,
            `${testCase.label} x ${action}: expected valid=${expectSpec.valid}`
          );
          assert.strictEqual(
            result.code,
            expectSpec.code,
            `${testCase.label} x ${action}: expected code=${expectSpec.code}`
          );
          if (action === "medicine" && !result.valid) {
            assert.strictEqual(
              result.message,
              "Vui lòng thực hiện bước Chăm sóc cấp 2 trước khi kê Thuốc cbm cs."
            );
            assert.doesNotMatch(result.message, /Thụt tháo/);
          }
          if (action === "enema") {
            assert.strictEqual(result.message, "Thao tác chuẩn bị mổ không hợp lệ.");
          }
        }
      }
    });

    await t.test("malformed states and prototype-unsafe action keys", () => {
      for (const badState of [null, undefined, [], { stage: "UNKNOWN" }]) {
        assert.deepStrictEqual(preopDomain.validatePreopStageTransition(badState, "care"), {
          valid: true,
          code: null,
          message: null,
        });
        assert.deepStrictEqual(preopDomain.validatePreopStageTransition(badState, "cement"), {
          valid: true,
          code: null,
          message: null,
        });
        assert.strictEqual(
          preopDomain.validatePreopStageTransition(badState, "medicine").code,
          "STAGE_VIOLATION"
        );
        assert.strictEqual(
          preopDomain.validatePreopStageTransition(badState, "enema").code,
          "INVALID_ACTION"
        );
      }

      for (const badAction of ["__proto__", "constructor", "prototype", "unknown", null]) {
        const res = preopDomain.validatePreopStageTransition({ stage: "IDLE" }, badAction);
        assert.deepStrictEqual(res, {
          valid: false,
          code: "INVALID_ACTION",
          message: "Thao tác chuẩn bị mổ không hợp lệ.",
        });
      }
    });
  });

  it("3. verifies sanitizePreopSessionState() legacy ENEMA_ORDERED -> CARE_CREATED migration and self-heal", () => {
    assert.strictEqual(preopDomain.sanitizePreopSessionState, uiHelpers.sanitizePreopSessionState);
    assert.strictEqual("LEGACY_ENEMA_ORDERED_STAGE" in uiHelpers, false);
    assert.strictEqual(uiHelpers.LEGACY_ENEMA_ORDERED_STAGE, undefined);

    const legacyValid = {
      stage: "ENEMA_ORDERED",
      toDieuTriId: 1281905,
      thoiGianYLenh: "2026-12-29 08:00:00",
      templateCase: "co",
      mealOrderedDates: ["2026-12-30"],
      pendingMealsByDate: {
        "2026-12-31": {
          toDieuTriId: 1281999,
          thoiGianYLenh: "2026-12-31 06:00:00",
          mealOrdered: false,
        },
      },
      updatedAt: 123456,
    };

    assert.deepStrictEqual(uiHelpers.sanitizePreopSessionState(legacyValid), {
      stage: "CARE_CREATED",
      toDieuTriId: 1281905,
      thoiGianYLenh: "2026-12-29 08:00:00",
      templateCase: "co",
      mealOrderedDates: ["2026-12-30"],
      pendingMealsByDate: {
        "2026-12-31": {
          toDieuTriId: 1281999,
          thoiGianYLenh: "2026-12-31 06:00:00",
          mealOrdered: false,
        },
      },
      updatedAt: 123456,
    });

    // String numeric ID parses cleanly during migration
    const legacyStringId = uiHelpers.sanitizePreopSessionState({
      ...legacyValid,
      toDieuTriId: "1281905",
    });
    assert.strictEqual(legacyStringId.stage, "CARE_CREATED");
    assert.strictEqual(legacyStringId.toDieuTriId, 1281905);

    // Missing/zero/negative/non-numeric IDs self-heal to IDLE while preserving non-sheet metadata
    for (const badId of [undefined, null, 0, -42, "abc", ""]) {
      const healed = uiHelpers.sanitizePreopSessionState({
        ...legacyValid,
        toDieuTriId: badId,
      });
      assert.deepStrictEqual(healed, {
        stage: "IDLE",
        toDieuTriId: null,
        thoiGianYLenh: null,
        templateCase: "co",
        mealOrderedDates: ["2026-12-30"],
        pendingMealsByDate: {
          "2026-12-31": {
            toDieuTriId: 1281999,
            thoiGianYLenh: "2026-12-31 06:00:00",
            mealOrdered: false,
          },
        },
        updatedAt: 123456,
      });
    }
  });

  it("4. verifies 7 deleted technical-service exports are absent while Agatop->Stiprol and Cement drug logic remain intact", () => {
    const deletedExports = [
      "selectEnemaServiceItem",
      "selectWardExecutionRoom",
      "selectPreferredPaymentType",
      "resolvePreferredPaymentTypeId",
      "hasExistingEnemaOrder",
      "buildEnemaTinhTienPayload",
      "buildEnemaCreatePayload",
    ];
    for (const exportName of deletedExports) {
      assert.strictEqual(
        exportName in preopDomain,
        false,
        `${exportName} must not be exported from preop-domain.js`
      );
      assert.strictEqual(preopDomain[exportName], undefined);
    }

    // Standard order set 21605 partition + Agatop -> Stiprol substitution
    const oosStock = createOrderSet21605Items({ agatopStock: 0, seduxenStock: 4173 });
    const partitioned = preopDomain.partitionOrderSet21605Items(oosStock, []);
    assert.strictEqual(partitioned.alreadyOrdered.length, 0);
    assert.deepStrictEqual(
      partitioned.toOrder.map((i) => i.ma),
      ["26.11021.1"]
    );
    assert.deepStrictEqual(
      partitioned.outOfStock.map((i) => i.ma),
      ["26.13124.4"]
    );

    assert.strictEqual(
      preopDomain.findDrugSubstitutionRule({ dichVuId: constants.PREOP_AGATOP_DRUG_ID })?.id,
      "agatop_to_stiprol"
    );

    const neededSubs = preopDomain.getNeededPreopSubstitutions(partitioned, []);
    assert.strictEqual(neededSubs.length, 1);
    assert.strictEqual(neededSubs[0].rule.id, "agatop_to_stiprol");

    // Anti-duplication when Stiprol is already ordered
    const neededWhenStiprolOrdered = preopDomain.getNeededPreopSubstitutions(partitioned, [
      { dichVuId: constants.PREOP_STIPROL_DRUG_ID, ma: constants.PREOP_STIPROL_DRUG_CODE },
    ]);
    assert.deepStrictEqual(neededWhenStiprolOrdered, []);

    const stiprolPick = preopDomain.selectReplacementDrugStockItem(
      [
        { dichVuId: 99999, ma: "OTHER", soLuongKhaDung: 999 },
        {
          dichVuId: constants.PREOP_STIPROL_DRUG_ID,
          ma: constants.PREOP_STIPROL_DRUG_CODE,
          ten: "Stiprol - 6.75g/9g",
          dsDuongDungId: [29],
          soLuongKhaDung: 200,
        },
      ],
      neededSubs[0].rule
    );
    assert.strictEqual(stiprolPick.status, "available");
    assert.strictEqual(stiprolPick.item.dichVuId, constants.PREOP_STIPROL_DRUG_ID);
    assert.strictEqual(stiprolPick.item.duongDungId, 29);

    // Cement exclusion of Agatop + Stiprol while retaining Seduxen
    const fullStock = createOrderSet21605Items({
      agatopStock: 10,
      seduxenStock: 4173,
      includeStiprol: true,
      stiprolStock: 200,
    });
    assert.strictEqual(
      preopDomain.isCementExcludedDrug({ dichVuId: constants.PREOP_AGATOP_DRUG_ID }),
      true
    );
    assert.strictEqual(
      preopDomain.isCementExcludedDrug({ ma: constants.PREOP_STIPROL_DRUG_CODE }),
      true
    );
    assert.strictEqual(
      preopDomain.isCementExcludedDrug({ dichVuId: 46074, ma: "26.11021.1" }),
      false
    );

    const filtered = preopDomain.filterOrderSet21605ItemsForCement(fullStock);
    assert.deepStrictEqual(
      filtered.includedItems.map((i) => i.ma),
      ["26.11021.1"]
    );
    assert.deepStrictEqual(
      filtered.excludedItems.map((i) => i.ma),
      ["26.13124.4", "26.13062.4"]
    );

    const cementPart = preopDomain.partitionOrderSet21605ItemsForCement(
      createOrderSet21605Items({ agatopStock: 0, seduxenStock: 4173 }),
      []
    );
    assert.deepStrictEqual(
      cementPart.toOrder.map((i) => i.ma),
      ["26.11021.1"]
    );
    assert.deepStrictEqual(
      cementPart.excludedItems.map((i) => i.ma),
      ["26.13124.4"]
    );
    assert.deepStrictEqual(cementPart.neededSubstitutions, []);

    const preExisting = preopDomain.detectPreExistingCementEnemaDrugs([
      { id: 701, dichVuId: constants.PREOP_AGATOP_DRUG_ID, tenDichVu: "Agatop - 133ml" },
      { id: 702, dichVuId: constants.PREOP_STIPROL_DRUG_ID, tenDichVu: "Stiprol - 6.75g/9g" },
    ]);
    assert.strictEqual(preExisting.hasPreExistingEnemaDrugs, true);
    assert.strictEqual(preExisting.detectedDrugs.length, 2);
    assert.match(preExisting.warningMessage, /Agatop - 133ml, Stiprol - 6\.75g\/9g/);
  });

  it("5. verifies computePreopPanelDisplay() 2-step badges, legacy folding, busy labels, and omitted enema keys", () => {
    const assertNoEnemaKeys = (display) => {
      assert.strictEqual("enemaEnabled" in display, false);
      assert.strictEqual("enemaButtonText" in display, false);
      assert.strictEqual(display.enemaEnabled, undefined);
      assert.strictEqual(display.enemaButtonText, undefined);
    };

    const noPatient = uiHelpers.computePreopPanelDisplay({ hasPatient: false });
    assertNoEnemaKeys(noPatient);
    assert.strictEqual(noPatient.stageBadgeText, "Chưa chọn BN");
    assert.strictEqual(noPatient.stageBadgeTone, "badge-muted");
    assert.strictEqual(noPatient.careEnabled, false);
    assert.strictEqual(noPatient.medicineEnabled, false);
    assert.strictEqual(noPatient.cementEnabled, false);
    assert.strictEqual(noPatient.mealEnabled, false);

    const noPatientLegacy = uiHelpers.computePreopPanelDisplay({
      hasPatient: false,
      stage: "ENEMA_ORDERED",
    });
    assertNoEnemaKeys(noPatientLegacy);
    assert.strictEqual(noPatientLegacy.stage, "CARE_CREATED");

    const idle = uiHelpers.computePreopPanelDisplay({
      hasPatient: true,
      stage: "IDLE",
      selectedMealDateKey: "2026-12-30",
      mealOrderedDates: [],
    });
    assertNoEnemaKeys(idle);
    assert.strictEqual(idle.stageBadgeText, "Bước 1/2: Chờ CS cấp 2");
    assert.strictEqual(idle.stageBadgeTone, "badge-muted");
    assert.strictEqual(idle.careToggleDisabled, false);
    assert.strictEqual(idle.careDateDisabled, false);
    assert.strictEqual(idle.careEnabled, true);
    assert.strictEqual(idle.medicineEnabled, false);
    assert.strictEqual(idle.cementEnabled, true);
    assert.strictEqual(idle.mealEnabled, true);
    assert.strictEqual(idle.mealDateDisabled, false);

    const careCreated = uiHelpers.computePreopPanelDisplay({
      hasPatient: true,
      stage: "CARE_CREATED",
    });
    assertNoEnemaKeys(careCreated);
    assert.strictEqual(careCreated.stageBadgeText, "Bước 2/2: Chờ Thuốc & ký");
    assert.strictEqual(careCreated.stageBadgeTone, "badge-warn");
    assert.strictEqual(careCreated.careToggleDisabled, true);
    assert.strictEqual(careCreated.careDateDisabled, true);
    assert.strictEqual(careCreated.careEnabled, false);
    assert.strictEqual(careCreated.medicineEnabled, true);
    assert.strictEqual(careCreated.cementEnabled, true);
    assert.strictEqual(careCreated.mealEnabled, true);

    const legacyEnema = uiHelpers.computePreopPanelDisplay({
      hasPatient: true,
      stage: "ENEMA_ORDERED",
    });
    assertNoEnemaKeys(legacyEnema);
    assert.strictEqual(legacyEnema.stage, "CARE_CREATED");
    assert.strictEqual(legacyEnema.stageBadgeText, "Bước 2/2: Chờ Thuốc & ký");
    assert.strictEqual(legacyEnema.stageBadgeTone, "badge-warn");
    assert.strictEqual(legacyEnema.medicineEnabled, true);
    assert.strictEqual(legacyEnema.cementEnabled, true);
    assert.strictEqual(legacyEnema.careEnabled, false);

    const completed = uiHelpers.computePreopPanelDisplay({
      hasPatient: true,
      stage: "COMPLETED",
    });
    assertNoEnemaKeys(completed);
    assert.strictEqual(completed.stageBadgeText, "Đã xong 2 bước CBM");
    assert.strictEqual(completed.stageBadgeTone, "badge-ok");
    assert.strictEqual(completed.careEnabled, false);
    assert.strictEqual(completed.medicineEnabled, false);
    assert.strictEqual(completed.cementEnabled, false);
    assert.strictEqual(completed.mealEnabled, true);

    const unknownStage = uiHelpers.computePreopPanelDisplay({
      hasPatient: true,
      stage: "NON_EXISTENT",
    });
    assertNoEnemaKeys(unknownStage);
    assert.strictEqual(unknownStage.stage, "IDLE");
    assert.strictEqual(unknownStage.stageBadgeText, "Bước 1/2: Chờ CS cấp 2");

    // Busy labels & meal already ordered
    const busyExpectations = [
      { busyAction: "care", field: "careButtonText", text: "Đang tạo CS cấp 2..." },
      { busyAction: "medicine", field: "medicineButtonText", text: "Đang kê Thuốc & ký..." },
      { busyAction: "cement", field: "cementButtonText", text: "Đang chạy CBM Bơm xi măng..." },
      { busyAction: "meal", field: "mealButtonText", text: "Đang đặt Suất ăn..." },
    ];
    for (const spec of busyExpectations) {
      const busyDisplay = uiHelpers.computePreopPanelDisplay({
        hasPatient: true,
        stage: "CARE_CREATED",
        busy: true,
        busyAction: spec.busyAction,
      });
      assertNoEnemaKeys(busyDisplay);
      assert.strictEqual(busyDisplay[spec.field], spec.text);
      assert.strictEqual(busyDisplay.careEnabled, false);
      assert.strictEqual(busyDisplay.medicineEnabled, false);
      assert.strictEqual(busyDisplay.cementEnabled, false);
      assert.strictEqual(busyDisplay.mealEnabled, false);
      assert.strictEqual(busyDisplay.mealDateDisabled, true);
    }

    const mealDone = uiHelpers.computePreopPanelDisplay({
      hasPatient: true,
      stage: "COMPLETED",
      selectedMealDateKey: "2026-12-30",
      mealOrderedDates: ["2026-12-30"],
    });
    assertNoEnemaKeys(mealDone);
    assert.strictEqual(mealDone.mealEnabled, false);
    assert.strictEqual(mealDone.mealButtonText, "Đã đặt Suất ăn");
  });

  it("6. verifies formatPreopActionOutcome() copy, removed DUPLICATE_ENEMA/enema branches, and error guidance", () => {
    const careSuccess = uiHelpers.formatPreopActionOutcome("care", {
      ok: true,
      data: { toDieuTriId: 1281905 },
    });
    assert.deepStrictEqual(careSuccess, {
      type: "success",
      message: "Đã tạo Chăm sóc cấp 2 (Tờ #1281905) — tiếp theo: Thuốc cbm cs.",
      details: [],
    });
    assert.doesNotMatch(careSuccess.message, /Thụt tháo/);

    const careWarn = uiHelpers.formatPreopActionOutcome("care", {
      ok: true,
      data: { toDieuTriId: 1281905 },
      warnings: ["Đã lấy CĐ vào viện."],
    });
    assert.deepStrictEqual(careWarn, {
      type: "warning",
      message: "Đã tạo Chăm sóc cấp 2 (Tờ #1281905) — tiếp theo: Thuốc cbm cs (lưu ý):",
      details: ["Đã lấy CĐ vào viện."],
    });
    assert.doesNotMatch(careWarn.message, /Thụt tháo/);

    const medSuccess = uiHelpers.formatPreopActionOutcome("medicine", { ok: true });
    assert.deepStrictEqual(medSuccess, {
      type: "success",
      message: "Đã kê bộ thuốc CBM CS & ký Tờ điều trị (P088) thành công.",
      details: [],
    });

    const medWarn = uiHelpers.formatPreopActionOutcome("medicine", {
      ok: true,
      warnings: ["Đã thay Agatop bằng Stiprol."],
    });
    assert.deepStrictEqual(medWarn, {
      type: "warning",
      message: "Đã kê thuốc còn tồn kho & ký P088 (có thuốc hết tồn kho):",
      details: ["Đã thay Agatop bằng Stiprol."],
    });

    const medErr = uiHelpers.formatPreopActionOutcome(
      "medicine",
      { ok: false, code: "UNAUTHORIZED" },
      (msg, code) => `${msg} [${code}]`
    );
    assert.deepStrictEqual(medErr, {
      type: "error",
      message: "Không thể kê thuốc CBM CS. [UNAUTHORIZED]",
      details: [],
    });

    const cementSuccess = uiHelpers.formatPreopActionOutcome("cement", {
      ok: true,
      data: { toDieuTriId: 1286926 },
    });
    assert.deepStrictEqual(cementSuccess, {
      type: "success",
      message:
        "Đã hoàn tất CBM Bơm xi măng (Tờ #1286926) & ký Tờ điều trị (P088) thành công (đã bỏ qua Agatop/Stiprol).",
      details: [],
    });
    assert.doesNotMatch(cementSuccess.message, /Thụt tháo/);

    const cementWarn = uiHelpers.formatPreopActionOutcome("cement", {
      ok: true,
      data: { toDieuTriId: 1286926 },
      warnings: ["Phát hiện thuốc thụt đã kê sẵn."],
    });
    assert.deepStrictEqual(cementWarn, {
      type: "warning",
      message:
        "Đã hoàn tất CBM Bơm xi măng (Tờ #1286926) & ký P088 (đã bỏ qua Agatop/Stiprol — lưu ý):",
      details: ["Phát hiện thuốc thụt đã kê sẵn."],
    });
    assert.doesNotMatch(cementWarn.message, /Thụt tháo/);

    assert.deepStrictEqual(uiHelpers.formatPreopActionOutcome("cement", null), {
      type: "error",
      message: "Không thể thực hiện CBM Bơm xi măng.",
      details: [],
    });

    const mealSuccess = uiHelpers.formatPreopActionOutcome("meal", {
      ok: true,
      data: { dateKey: "2026-12-30" },
    });
    assert.deepStrictEqual(mealSuccess, {
      type: "success",
      message: "Đã đặt Suất ăn (2026-12-30) & ký P088 thành công.",
      details: [],
    });

    const mealWarn = uiHelpers.formatPreopActionOutcome("meal", {
      ok: true,
      data: { dateKey: "2026-12-30" },
      warnings: ["Cảnh báo chẩn đoán."],
    });
    assert.deepStrictEqual(mealWarn, {
      type: "warning",
      message: "Đã đặt Suất ăn (2026-12-30) & ký P088 thành công (lưu ý):",
      details: ["Cảnh báo chẩn đoán."],
    });

    assert.deepStrictEqual(uiHelpers.formatPreopActionOutcome("meal", { ok: false }), {
      type: "error",
      message: "Không thể đặt Suất ăn.",
      details: [],
    });

    // DUPLICATE_ENEMA no longer triggers an Enema-specific warning message
    const legacyDup = uiHelpers.formatPreopActionOutcome("care", {
      ok: true,
      code: "DUPLICATE_ENEMA",
      data: { toDieuTriId: 1281905 },
    });
    assert.strictEqual(legacyDup.type, "success");
    assert.doesNotMatch(legacyDup.message, /Thụt tháo/);

    const genericWarnFlag = uiHelpers.formatPreopActionOutcome("medicine", {
      ok: true,
      warning: true,
      warnings: ["Chi tiết 1"],
    });
    assert.deepStrictEqual(genericWarnFlag, {
      type: "warning",
      message: "Thao tác chuẩn bị mổ hoàn tất (có lưu ý):",
      details: ["Chi tiết 1"],
    });

    assert.deepStrictEqual(uiHelpers.formatPreopActionOutcome("enema", { ok: false }), {
      type: "error",
      message: "Thao tác chuẩn bị mổ thất bại.",
      details: [],
    });
    assert.deepStrictEqual(uiHelpers.formatPreopActionOutcome("__proto__", { ok: false }), {
      type: "error",
      message: "Thao tác chuẩn bị mổ thất bại.",
      details: [],
    });
  });

  it("7. verifies static purity, ui-helpers import boundary, and zero residual technical-service Enema literals", () => {
    const constantsRaw = fs.readFileSync(path.join(SHARED_DIR, "constants.js"), "utf8");
    const preopDomainRaw = fs.readFileSync(path.join(SHARED_DIR, "preop-domain.js"), "utf8");
    const uiHelpersRaw = fs.readFileSync(path.join(SHARED_DIR, "ui-helpers.js"), "utf8");

    for (const [fileName, raw] of [
      ["constants.js", constantsRaw],
      ["preop-domain.js", preopDomainRaw],
      ["ui-helpers.js", uiHelpersRaw],
    ]) {
      const codeOnly = stripComments(raw);
      for (const forbidden of [
        /\bwindow\b/,
        /\bdocument\b/,
        /\bchrome(?!-extension:)\b/,
        /\bchrome\./,
        /\.toISOString\s*\(/,
        /\binnerHTML\b/,
      ]) {
        assert.doesNotMatch(
          codeOnly,
          forbidden,
          `${fileName} must not match forbidden purity pattern ${forbidden}`
        );
      }
    }

    assert.deepStrictEqual(extractStaticImportSpecifiers(uiHelpersRaw).sort(), [
      "./constants.js",
      "./url-parser.js",
    ]);

    for (const [fileName, raw] of [
      ["constants.js", constantsRaw],
      ["preop-domain.js", preopDomainRaw],
    ]) {
      for (const forbiddenToken of [
        "ENEMA_ORDERED",
        "PREOP_ENEMA_",
        "09090090",
        "17891",
        "Thụt tháo",
        "RECEPTION_COUNTER_ORIGIN_PREFIX",
        "RUN_PREOP_ENEMA",
      ]) {
        assert.strictEqual(
          raw.includes(forbiddenToken),
          false,
          `${fileName} must contain zero occurrences of "${forbiddenToken}"`
        );
      }
    }

    const uiHelpersCode = stripComments(uiHelpersRaw);
    const enemaOrderedMatches = uiHelpersCode.match(/\bENEMA_ORDERED\b/g) ?? [];
    assert.strictEqual(
      enemaOrderedMatches.length,
      1,
      "ENEMA_ORDERED token in ui-helpers.js code must appear strictly once in LEGACY_ENEMA_ORDERED_STAGE"
    );
    assert.match(
      uiHelpersCode,
      /const\s+LEGACY_ENEMA_ORDERED_STAGE\s*=\s*"ENEMA_ORDERED"\s*;/
    );
    const enemaOrderedLiteralMatches = uiHelpersCode.match(/"ENEMA_ORDERED"/g) ?? [];
    assert.strictEqual(enemaOrderedLiteralMatches.length, 1);

    for (const forbiddenUiToken of [
      "DUPLICATE_ENEMA",
      "enemaEnabled",
      "enemaButtonText",
      "Thụt tháo",
    ]) {
      assert.strictEqual(
        uiHelpersCode.includes(forbiddenUiToken),
        false,
        `ui-helpers.js must contain zero occurrences of "${forbiddenUiToken}"`
      );
    }
  });
});
