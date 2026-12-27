import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PREOP_AGATOP_DRUG_CODE,
  PREOP_AGATOP_DRUG_ID,
  PREOP_DRUG_ORDER_TYPE,
  PREOP_DRUG_SUBSTITUTIONS,
  PREOP_STIPROL_DRUG_CODE,
  PREOP_STIPROL_DRUG_ID,
  PREOP_STIPROL_ROUTE_ID,
} from "../src/shared/constants.js";
import {
  buildMedicineCreatePayload,
  buildMedicineInteractionPayload,
  buildMedicineTinhTienPayload,
  findDrugSubstitutionRule,
  getNeededPreopSubstitutions,
  partitionOrderSet21605Items,
  selectReplacementDrugStockItem,
} from "../src/shared/preop-domain.js";
import { formatPreopActionOutcome } from "../src/shared/ui-helpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

function createSampleOrderSetItems({ agatopStock = 0, seduxenStock = 4173 } = {}) {
  return [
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
}

function createSampleStiprolStockItem(overrides = {}) {
  return {
    dichVuId: PREOP_STIPROL_DRUG_ID,
    ma: PREOP_STIPROL_DRUG_CODE,
    ten: "Stiprol - 6.75g/9g",
    loaiDichVu: 90,
    loaiDonThuoc: 10,
    khoId: 402,
    dsDuongDungId: [29],
    soLuongKhaDung: 2163,
    ...overrides,
  };
}

describe("v5.7 Phase 01: Stiprol Substitution Domain, Uniform Builder & Shared Formatter", () => {
  it("1. verifies PREOP_DRUG_SUBSTITUTIONS deep immutability and Agatop/Stiprol configuration constants", () => {
    assert.equal(PREOP_AGATOP_DRUG_ID, 46161);
    assert.equal(PREOP_AGATOP_DRUG_CODE, "26.13124.4");
    assert.equal(PREOP_STIPROL_DRUG_ID, 46119);
    assert.equal(PREOP_STIPROL_DRUG_CODE, "26.13062.4");
    assert.equal(PREOP_STIPROL_ROUTE_ID, 29);

    assert.equal(Object.isFrozen(PREOP_DRUG_SUBSTITUTIONS), true);
    assert.equal(PREOP_DRUG_SUBSTITUTIONS.length, 1);

    const rule = PREOP_DRUG_SUBSTITUTIONS[0];
    assert.equal(Object.isFrozen(rule), true);
    assert.equal(Object.isFrozen(rule.original), true);
    assert.equal(Object.isFrozen(rule.replacement), true);
    assert.equal(rule.id, "agatop_to_stiprol");

    assert.deepEqual(rule.original, {
      dichVuId: 46161,
      ma: "26.13124.4",
      ten: "Agatop - 133ml",
    });
    assert.deepEqual(rule.replacement, {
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

    assert.throws(() => {
      rule.replacement.defaultDuongDungId = 99;
    }, TypeError);
    assert.throws(() => {
      PREOP_DRUG_SUBSTITUTIONS.push({});
    }, TypeError);
  });

  it("2. verifies findDrugSubstitutionRule() and getNeededPreopSubstitutions() deduplication & anti-duplication matrix", () => {
    assert.equal(findDrugSubstitutionRule({ dichVuId: 46161 })?.id, "agatop_to_stiprol");
    assert.equal(findDrugSubstitutionRule({ ma: "26.13124.4" })?.id, "agatop_to_stiprol");
    assert.equal(findDrugSubstitutionRule({ maDichVu: "26.13124.4" })?.id, "agatop_to_stiprol");
    assert.equal(findDrugSubstitutionRule({ dichVuId: 46074, ma: "26.11021.1" }), null);
    assert.equal(findDrugSubstitutionRule(null), null);

    // Case A: Agatop in stock -> no substitution needed
    const inStockPartition = partitionOrderSet21605Items(
      createSampleOrderSetItems({ agatopStock: 5 }),
      []
    );
    assert.deepEqual(getNeededPreopSubstitutions(inStockPartition, []), []);

    // Case B: Agatop OOS & neither Agatop nor Stiprol ordered -> triggers agatop_to_stiprol
    const oosPartition = partitionOrderSet21605Items(
      createSampleOrderSetItems({ agatopStock: 0 }),
      []
    );
    const needed = getNeededPreopSubstitutions(oosPartition, []);
    assert.equal(needed.length, 1);
    assert.equal(needed[0].rule.id, "agatop_to_stiprol");
    assert.equal(needed[0].originalItem.dichVuId, 46161);

    // Case C: Duplicate OOS Agatop items in partition only yield 1 substitution
    const duplicateOos = {
      alreadyOrdered: [],
      toOrder: [],
      outOfStock: [
        { dichVuId: 46161, ma: "26.13124.4" },
        { dichVuId: 46161, ma: "26.13124.4" },
      ],
    };
    assert.equal(getNeededPreopSubstitutions(duplicateOos, []).length, 1);

    // Case D: Agatop already ordered on sheet -> no substitution
    const agatopAlreadyPartition = partitionOrderSet21605Items(
      createSampleOrderSetItems({ agatopStock: 0 }),
      [{ id: 20629990, dichVuId: 46161, maDichVu: "26.13124.4" }]
    );
    assert.deepEqual(
      getNeededPreopSubstitutions(agatopAlreadyPartition, [
        { id: 20629990, dichVuId: 46161, maDichVu: "26.13124.4" },
      ]),
      []
    );

    // Case E: Stiprol already on sheet via dichVuId (with unrelated order-line id) -> no substitution
    assert.deepEqual(
      getNeededPreopSubstitutions(oosPartition, [{ id: 20629994, dichVuId: 46119 }]),
      []
    );

    // Case F: Stiprol already on sheet via maDichVu -> no substitution
    assert.deepEqual(
      getNeededPreopSubstitutions(oosPartition, [{ id: 20629994, maDichVu: "26.13062.4" }]),
      []
    );

    // Case G: Stiprol already inside order set toOrder (e.g. if HIS later adds it to 21605) -> no substitution
    const stiprolInOrderSet = partitionOrderSet21605Items(
      [...createSampleOrderSetItems({ agatopStock: 0 }), createSampleStiprolStockItem()],
      []
    );
    assert.deepEqual(getNeededPreopSubstitutions(stiprolInOrderSet, []), []);
    assert.deepEqual(getNeededPreopSubstitutions(null, null), []);
  });

  it("3. verifies selectReplacementDrugStockItem() exact matching, route resolution, and available/out_of_stock/missing states", () => {
    const rule = PREOP_DRUG_SUBSTITUTIONS[0];
    const unrelatedFirst = {
      dichVuId: 99999,
      ma: "99.99999.9",
      ten: "Unrelated Suppository",
      dsDuongDungId: [12],
      soLuongKhaDung: 500,
    };

    // Ignores unrelated item at index 0 and selects matching Stiprol at index 1
    const matchedWithCatalogRoute = selectReplacementDrugStockItem(
      [unrelatedFirst, createSampleStiprolStockItem({ dsDuongDungId: [29] })],
      rule
    );
    assert.equal(matchedWithCatalogRoute.status, "available");
    assert.equal(matchedWithCatalogRoute.hasCatalogRoute, true);
    assert.equal(matchedWithCatalogRoute.item.dichVuId, 46119);
    assert.equal(matchedWithCatalogRoute.item.duongDungId, 29);
    assert.equal(matchedWithCatalogRoute.item.chiDinhDichVuKemTheo, true);
    assert.equal(matchedWithCatalogRoute.item.soLuongChiDinh, 1);
    assert.equal(matchedWithCatalogRoute.item.soLuong1Lan, 1);
    assert.equal(matchedWithCatalogRoute.item.soLan1Ngay, 1);
    assert.equal(matchedWithCatalogRoute.item.soNgay, 1);
    assert.equal(
      matchedWithCatalogRoute.item.cachDung,
      "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp"
    );

    // Missing dsDuongDungId falls back to defaultDuongDungId (29) with hasCatalogRoute: false
    const matchedFallbackRoute = selectReplacementDrugStockItem(
      [createSampleStiprolStockItem({ dsDuongDungId: null, duongDungId: null })],
      rule
    );
    assert.equal(matchedFallbackRoute.status, "available");
    assert.equal(matchedFallbackRoute.hasCatalogRoute, false);
    assert.equal(matchedFallbackRoute.item.duongDungId, 29);

    // overrideDuongDungId (from dm-dv-kho) sets hasCatalogRoute: true
    const matchedOverrideRoute = selectReplacementDrugStockItem(
      [createSampleStiprolStockItem({ dsDuongDungId: [] })],
      rule,
      { overrideDuongDungId: 29 }
    );
    assert.equal(matchedOverrideRoute.status, "available");
    assert.equal(matchedOverrideRoute.hasCatalogRoute, true);
    assert.equal(matchedOverrideRoute.item.duongDungId, 29);

    // Matches by ma even when dichVuId is omitted, and reports out_of_stock when soLuongKhaDung === 0
    const outOfStockMatch = selectReplacementDrugStockItem(
      [
        {
          ma: "26.13062.4",
          ten: "Stiprol - 6.75g/9g",
          soLuongKhaDung: 0,
        },
      ],
      rule
    );
    assert.equal(outOfStockMatch.status, "out_of_stock");
    assert.equal(outOfStockMatch.item.soLuongKhaDung, 0);
    assert.equal(outOfStockMatch.item.duongDungId, 29);

    // Empty or non-matching stock returns missing
    assert.deepEqual(selectReplacementDrugStockItem([], rule), {
      status: "missing",
      item: null,
      reason: "NOT_FOUND",
    });
    assert.deepEqual(selectReplacementDrugStockItem([unrelatedFirst], rule), {
      status: "missing",
      item: null,
      reason: "NOT_FOUND",
    });
  });

  it("4. verifies batched Seduxen + Stiprol tinh-tien, tuong-tac-thuoc, and create payloads against stiprol-flow", () => {
    const rule = PREOP_DRUG_SUBSTITUTIONS[0];
    const partition = partitionOrderSet21605Items(
      createSampleOrderSetItems({ agatopStock: 0, seduxenStock: 4173 }),
      []
    );
    const stiprol = selectReplacementDrugStockItem(
      [createSampleStiprolStockItem()],
      rule
    );
    assert.equal(stiprol.status, "available");

    const batchItems = [...partition.toOrder, stiprol.item];
    const ctx = {
      patientId: 594809,
      toDieuTriId: 1286926,
      khoaChiDinhId: 180,
      khoId: 402,
    };

    const tinhTien = buildMedicineTinhTienPayload(batchItems, ctx);
    assert.deepEqual(tinhTien, [
      {
        nbDotDieuTriId: 594809,
        nbDichVu: {
          dichVuId: 46074,
          soLuong: 2,
          khoaChiDinhId: 180,
          chiDinhTuDichVuId: 1286926,
          chiDinhTuLoaiDichVu: 210,
          tuTra: null,
          khongTinhTien: false,
          nguonKhacId: null,
          loaiDichVu: 90,
        },
        nbDvKho: { khoId: 402 },
        lyDoChiDinh: null,
      },
      {
        nbDotDieuTriId: 594809,
        nbDichVu: {
          dichVuId: 46119,
          soLuong: 1,
          khoaChiDinhId: 180,
          chiDinhTuDichVuId: 1286926,
          chiDinhTuLoaiDichVu: 210,
          tuTra: null,
          khongTinhTien: false,
          nguonKhacId: null,
          loaiDichVu: 90,
        },
        nbDvKho: { khoId: 402 },
        lyDoChiDinh: null,
      },
    ]);

    const interact = buildMedicineInteractionPayload(batchItems, ctx);
    assert.equal(interact.length, 2);
    assert.equal(interact[0]._dichVuId, 46074);
    assert.equal(interact[0].loaiDonThuoc, PREOP_DRUG_ORDER_TYPE);
    assert.equal("duongDungId" in interact[0], false);
    assert.equal(interact[0].nbDichVu.chiDinhDichVuKemTheo, null);

    assert.equal(interact[1]._dichVuId, 46119);
    assert.equal(interact[1].loaiDonThuoc, PREOP_DRUG_ORDER_TYPE);
    assert.equal(interact[1].duongDungId, 29);
    assert.equal(interact[1].nbDichVu.chiDinhDichVuKemTheo, true);
    assert.equal(
      interact[1].cachDung,
      "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp"
    );

    const create = buildMedicineCreatePayload(batchItems, ctx);
    assert.equal(create.length, 2);
    assert.equal("_dichVuId" in create[0], false);
    assert.equal("_dichVuId" in create[1], false);
    assert.equal("duongDungId" in create[0], false);
    assert.equal(create[0].nbDichVu.chiDinhDichVuKemTheo, null);
    assert.equal(create[0].loaiDonThuoc, 20);
    assert.equal(create[1].duongDungId, 29);
    assert.equal(create[1].nbDichVu.chiDinhDichVuKemTheo, true);
    assert.equal(create[1].nbDichVu.soLuong, 1);
    assert.equal(create[1].soLuong1Lan, 1);
    assert.equal(create[1].soLan1Ngay, 1);
    assert.equal(create[1].soNgay, 1);
    assert.equal(create[1].loaiDonThuoc, 20);
    assert.equal(
      create[1].cachDung,
      "Thụt hậu môn - trực tràng ngày 1 lần, mỗi lần 1 tuýp"
    );

    // Existing stocked Agatop payload remains unchanged (no duongDungId key, chiDinhDichVuKemTheo: null)
    const stockedAgatopBatch = buildMedicineCreatePayload(
      createSampleOrderSetItems({ agatopStock: 10 }),
      ctx
    );
    assert.equal("duongDungId" in stockedAgatopBatch[0], false);
    assert.equal(stockedAgatopBatch[0].nbDichVu.chiDinhDichVuKemTheo, null);
  });

  it("5. verifies formatPreopActionOutcome() across warnings, success actions, and error guidance", () => {
    const subWarning = formatPreopActionOutcome("medicine", {
      ok: true,
      message: "Đã kê thuốc & ký P088 (đã thay Agatop bằng Stiprol):",
      warnings: ["Agatop - 133ml hết tồn kho — đã tự động thay thế bằng Stiprol - 6.75g/9g."],
    });
    assert.deepEqual(subWarning, {
      type: "warning",
      message: "Đã kê thuốc & ký P088 (đã thay Agatop bằng Stiprol):",
      details: ["Agatop - 133ml hết tồn kho — đã tự động thay thế bằng Stiprol - 6.75g/9g."],
    });

    const fallbackWarningHeader = formatPreopActionOutcome("medicine", {
      ok: true,
      warnings: ["Agatop - 133ml: hết tồn kho", "", null],
    });
    assert.deepEqual(fallbackWarningHeader, {
      type: "warning",
      message: "Đã kê thuốc còn tồn kho & ký P088 (có thuốc hết tồn kho):",
      details: ["Agatop - 133ml: hết tồn kho"],
    });

    const dupEnema = formatPreopActionOutcome("enema", {
      ok: true,
      code: "DUPLICATE_ENEMA",
      warning: true,
    });
    assert.equal(dupEnema.type, "warning");
    assert.match(dupEnema.message, /Đã có Thụt tháo/);
    assert.deepEqual(dupEnema.details, []);

    assert.deepEqual(
      formatPreopActionOutcome("care", { ok: true, data: { toDieuTriId: 1286926 } }),
      {
        type: "success",
        message: "Đã tạo Chăm sóc cấp 2 (Tờ #1286926) — tiếp theo: Thụt tháo.",
        details: [],
      }
    );
    assert.deepEqual(formatPreopActionOutcome("enema", { ok: true }), {
      type: "success",
      message: "Đã chỉ định Thụt tháo — tiếp theo: Thuốc cbm cs.",
      details: [],
    });
    assert.deepEqual(formatPreopActionOutcome("medicine", { ok: true }), {
      type: "success",
      message: "Đã kê bộ thuốc CBM CS & ký Tờ điều trị (P088) thành công.",
      details: [],
    });
    assert.deepEqual(
      formatPreopActionOutcome("meal", { ok: true, data: { dateKey: "2026-12-05" } }),
      {
        type: "success",
        message: "Đã đặt Suất ăn (2026-12-05) & ký P088 thành công.",
        details: [],
      }
    );

    const errWithGuidance = formatPreopActionOutcome(
      "medicine",
      { ok: false, code: "UNAUTHORIZED", message: "Phiên HIS hết hạn." },
      (msg, code) => `${msg} [${code}]`
    );
    assert.deepEqual(errWithGuidance, {
      type: "error",
      message: "Phiên HIS hết hạn. [UNAUTHORIZED]",
      details: [],
    });

    const nullResponseErr = formatPreopActionOutcome("care", null);
    assert.deepEqual(nullResponseErr, {
      type: "error",
      message: "Không thể tạo Chăm sóc cấp 2.",
      details: [],
    });
  });

  it("6. verifies static purity of constants.js, preop-domain.js, and ui-helpers.js", () => {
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
