import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ADDRESS_COPY_BUTTON_LABEL,
  ADDRESS_COPY_FEEDBACK_LABEL,
  MUC_A_MOUNT_SLOTS,
  PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX,
} from "../src/shared/constants.js";
import {
  buildPatientAddressLookupPrompt,
  computeMucADisplay,
  normalizeAddressText,
  resolveMucAMountTarget,
} from "../src/shared/ui-helpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

const EXPECTED_PREFIX =
  "Tra cứu online địa chỉ dưới đây trước sáp nhập năm 2025 thuộc tỉnh/thành phố nào trong hệ thống 63 tỉnh thành cũ. Chỉ trả lời tên tỉnh/thành phố cũ, đối chiếu nguồn chính thức, không suy đoán. Địa chỉ: ";

function extractStaticImportSpecifiers(sourceCode) {
  const codeOnly = sourceCode
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  const specifiers = [];
  const staticImportRegex = /\bimport\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  let match;
  while ((match = staticImportRegex.exec(codeOnly)) !== null) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

describe("v5.17 Phase 01: Shared Address Prompt & Mục A View-Model Helpers", () => {
  it("1. exports verbatim prompt/label constants and deeply frozen MUC_A_MOUNT_SLOTS", () => {
    assert.strictEqual(PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX, EXPECTED_PREFIX);
    assert.strictEqual(PATIENT_ADDRESS_LOOKUP_PROMPT_PREFIX.endsWith("Địa chỉ: "), true);
    assert.strictEqual(ADDRESS_COPY_BUTTON_LABEL, "Copy prompt");
    assert.strictEqual(ADDRESS_COPY_FEEDBACK_LABEL, "Đã copy!");

    assert.strictEqual(Object.isFrozen(MUC_A_MOUNT_SLOTS), true);
    assert.deepStrictEqual(MUC_A_MOUNT_SLOTS, {
      DISCHARGE: "discharge",
      CONSULTATION: "consultation",
    });
    assert.throws(() => {
      MUC_A_MOUNT_SLOTS.DISCHARGE = "other";
    }, TypeError);
    assert.throws(() => {
      MUC_A_MOUNT_SLOTS.EXTRA = "extra";
    }, TypeError);
  });

  it("2. normalizeAddressText collapses whitespace/NBSP and guards non-strings", () => {
    assert.strictEqual(normalizeAddressText(""), "");
    assert.strictEqual(normalizeAddressText("   \t\r\n\u00a0  "), "");
    assert.strictEqual(normalizeAddressText(null), "");
    assert.strictEqual(normalizeAddressText(undefined), "");
    assert.strictEqual(normalizeAddressText(12345), "");
    assert.strictEqual(normalizeAddressText({ address: "Hà Nội" }), "");

    assert.strictEqual(
      normalizeAddressText("  Thôn 1,\u00a0\u00a0Xã\tA,\n  Huyện B,   Tỉnh C  "),
      "Thôn 1, Xã A, Huyện B, Tỉnh C"
    );
    assert.strictEqual(
      normalizeAddressText("40 Tràng Thi, Hàng Bông, Hoàn Kiếm, Hà Nội"),
      "40 Tràng Thi, Hàng Bông, Hoàn Kiếm, Hà Nội"
    );
  });

  it("3. buildPatientAddressLookupPrompt returns exact plain-text prompt or empty string", () => {
    for (const emptyInput of ["", "   ", "\u00a0\n\t", null, undefined, 42, false, {}]) {
      assert.strictEqual(buildPatientAddressLookupPrompt(emptyInput), "");
    }

    const rawVietnamese = "  Số 12,\u00a0Phố\tABC,\nPhường X,  Quận Y, TP. Z  ";
    assert.strictEqual(
      buildPatientAddressLookupPrompt(rawVietnamese),
      `${EXPECTED_PREFIX}Số 12, Phố ABC, Phường X, Quận Y, TP. Z`
    );

    const htmlLikePayload = "  123 <script>alert(1)</script> & \"A\" 'B' > C  ";
    assert.strictEqual(
      buildPatientAddressLookupPrompt(htmlLikePayload),
      `${EXPECTED_PREFIX}123 <script>alert(1)</script> & "A" 'B' > C`
    );
  });

  it("4. resolveMucAMountTarget handles all activeTab x isClinicRoute combinations", () => {
    const tabCases = [
      { activeTab: "discharge", expected: MUC_A_MOUNT_SLOTS.DISCHARGE },
      { activeTab: "consultation", expected: MUC_A_MOUNT_SLOTS.CONSULTATION },
      { activeTab: "", expected: MUC_A_MOUNT_SLOTS.DISCHARGE },
      { activeTab: "invalid", expected: MUC_A_MOUNT_SLOTS.DISCHARGE },
      { activeTab: undefined, expected: MUC_A_MOUNT_SLOTS.DISCHARGE },
      { activeTab: null, expected: MUC_A_MOUNT_SLOTS.DISCHARGE },
    ];

    for (const { activeTab, expected } of tabCases) {
      assert.strictEqual(resolveMucAMountTarget({ activeTab, isClinicRoute: false }), expected);
      assert.strictEqual(resolveMucAMountTarget({ activeTab }), expected);
      assert.strictEqual(resolveMucAMountTarget({ activeTab, isClinicRoute: true }), null);
    }

    assert.strictEqual(resolveMucAMountTarget(), MUC_A_MOUNT_SLOTS.DISCHARGE);
    assert.strictEqual(resolveMucAMountTarget({ isClinicRoute: true }), null);
  });

  it("5. computeMucADisplay exposes compactCard matching collapsed across all 6 lifecycle states", () => {
    const states = [
      { name: "loading", input: { loading: true }, expectedCompact: false, expectedBadge: "Đang kiểm tra..." },
      { name: "unchecked", input: { checked: false }, expectedCompact: false, expectedBadge: "Chưa kiểm tra" },
      {
        name: "error-without-exists",
        input: { checked: true, error: "Lỗi mạng HIS", mucA: { exists: false, signed: false } },
        expectedCompact: false,
        expectedBadge: "Lỗi kiểm tra",
      },
      {
        name: "not_exists",
        input: { checked: true, mucA: { exists: false, signed: false } },
        expectedCompact: false,
        expectedBadge: "Không có",
      },
      {
        name: "unsigned",
        input: { checked: true, mucA: { exists: true, signed: false }, ngoaiKhoaText: "Đau lưng" },
        expectedCompact: false,
        expectedBadge: "Chưa ký",
      },
      {
        name: "signed",
        input: {
          checked: true,
          mucA: { exists: true, signed: true, signerName: "BS Nguyễn Văn A" },
          ngoaiKhoaText: "Đau cổ",
        },
        expectedCompact: true,
        expectedBadge: "Đã ký",
      },
    ];

    for (const { name, input, expectedCompact, expectedBadge } of states) {
      const vm = computeMucADisplay(input);
      assert.strictEqual(vm.badgeText, expectedBadge, `${name} badgeText mismatch`);
      assert.strictEqual(vm.collapsed, expectedCompact, `${name} collapsed mismatch`);
      assert.strictEqual(vm.compactCard, expectedCompact, `${name} compactCard mismatch`);
      assert.strictEqual(vm.compactCard, vm.collapsed, `${name} compactCard must equal collapsed`);
    }
  });

  it("6. keeps constants.js and ui-helpers.js pure with strict import allowlist", () => {
    const constantsSource = fs.readFileSync(path.join(SHARED_DIR, "constants.js"), "utf8");
    const uiHelpersSource = fs.readFileSync(path.join(SHARED_DIR, "ui-helpers.js"), "utf8");

    assert.deepStrictEqual(extractStaticImportSpecifiers(constantsSource), []);

    const uiHelperImports = extractStaticImportSpecifiers(uiHelpersSource).map((spec) =>
      path.basename(spec)
    );
    assert.deepStrictEqual(uiHelperImports.sort(), ["constants.js", "url-parser.js"]);

    for (const [fileName, source] of [
      ["constants.js", constantsSource],
      ["ui-helpers.js", uiHelpersSource],
    ]) {
      const codeOnly = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      assert.strictEqual(/\bwindow\b/.test(codeOnly), false, `${fileName} must not reference window`);
      assert.strictEqual(/\bdocument\b/.test(codeOnly), false, `${fileName} must not reference document`);
      assert.strictEqual(/\bchrome\s*\./.test(codeOnly), false, `${fileName} must not reference chrome.*`);
      assert.strictEqual(
        /\.toISOString\s*\(/.test(codeOnly),
        false,
        `${fileName} must not call .toISOString()`
      );
    }
  });
});
