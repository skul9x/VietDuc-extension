import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ALL_FOUR_FORM_SPECS,
  APPOINTMENT_FORM_CODE,
  DISCHARGE_CERT_FORM_CODE,
  DISCHARGE_MODES,
  PRESCRIPTION_FORM_CODE,
  REFERRAL_FORM_CODE,
  STORAGE_KEYS,
  SURGERY_CERT_FORM_CODE,
} from "../src/shared/constants.js";
import {
  computeFourFormsDisplay,
  computeReferralFourFormsDisplay,
  getFourFormLegendEntries,
} from "../src/shared/referral-domain.js";
import {
  loadFormLegendOpen,
  saveFormLegendOpen,
  subscribeFormLegendOpen,
} from "../src/shared/discharge-settings.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

function createMockLocalStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();

  const storageOnChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    emit(changes, areaName = "local") {
      for (const fn of listeners) {
        fn(changes, areaName);
      }
    },
  };

  const storage = {
    async get(key) {
      if (typeof key === "string") {
        return store.has(key) ? { [key]: store.get(key) } : {};
      }
      return Object.fromEntries(store.entries());
    },
    async set(items) {
      const changes = {};
      for (const [k, v] of Object.entries(items ?? {})) {
        const oldValue = store.has(k) ? store.get(k) : undefined;
        store.set(k, v);
        changes[k] = { oldValue, newValue: v };
      }
      storageOnChanged.emit(changes, "local");
    },
  };

  return { store, storage, storageOnChanged };
}

describe("v5.4 Phase 01: Shared Legend Model, Sub-Badge Tooltips & Storage Persistence", () => {
  it("1. verifies getFourFormLegendEntries() order, immutability, labels from ALL_FOUR_FORM_SPECS, and STORAGE_KEYS.FORM_LEGEND_OPEN", () => {
    assert.equal(STORAGE_KEYS.FORM_LEGEND_OPEN, "formLegendOpen");

    const entries = getFourFormLegendEntries();
    assert.equal(Object.isFrozen(entries), true);
    assert.equal(entries.length, 5);

    const expectedCodes = [
      DISCHARGE_CERT_FORM_CODE,
      SURGERY_CERT_FORM_CODE,
      APPOINTMENT_FORM_CODE,
      PRESCRIPTION_FORM_CODE,
      REFERRAL_FORM_CODE,
    ];
    assert.deepEqual(
      entries.map((e) => e.code),
      expectedCodes
    );

    const specByCode = new Map(ALL_FOUR_FORM_SPECS.map((s) => [s.formCode, s]));
    for (const entry of entries) {
      assert.equal(Object.isFrozen(entry), true);
      assert.equal(entry.label, specByCode.get(entry.code)?.label);
    }

    assert.deepEqual(entries, [
      { code: "P036", label: "Giấy ra viện", note: "" },
      { code: "P060", label: "Giấy chứng nhận PT", note: "" },
      { code: "P1324", label: "Giấy hẹn khám", note: "" },
      { code: "P025", label: "Đơn thuốc", note: "Chế độ Ra viện" },
      { code: "P054", label: "Giấy chuyển tuyến", note: "Chế độ Chuyển tuyến" },
    ]);
  });

  it("2. verifies computeFourFormsDisplay() populates subBadges[k].tooltip across RA_VIEN and CHUYEN_TUYEN states", () => {
    // Unchecked state (RA_VIEN)
    const rvUnchecked = computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      checked: false,
    });
    assert.deepEqual(Object.keys(rvUnchecked.subBadges), ["P036", "P060", "P1324", "P025"]);
    assert.equal(rvUnchecked.subBadges.P036.tooltip, "P036 — Giấy ra viện: Chưa kiểm tra");
    assert.equal(rvUnchecked.subBadges.P060.tooltip, "P060 — Giấy chứng nhận PT: Chưa kiểm tra");
    assert.equal(rvUnchecked.subBadges.P1324.tooltip, "P1324 — Giấy hẹn khám: Chưa kiểm tra");
    assert.equal(rvUnchecked.subBadges.P025.tooltip, "P025 — Đơn thuốc: Chưa kiểm tra");

    // Mixed state (RA_VIEN): signed P036, multi-item 1/2 P060, missing P1324, missing P025
    const rvMixed = computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      checked: true,
      forms: {
        P036: { exists: true, signed: true },
        P060: { exists: true, signed: false, totalCount: 2, signedCount: 1 },
        P1324: { exists: false, signed: false },
        P025: { exists: false, signed: false },
      },
    });
    assert.equal(rvMixed.subBadges.P036.text, "P036: Đã ký");
    assert.equal(rvMixed.subBadges.P036.tooltip, "P036 — Giấy ra viện: Đã ký");
    assert.equal(rvMixed.subBadges.P060.text, "P060: 1/2 đã ký");
    assert.equal(rvMixed.subBadges.P060.tooltip, "P060 — Giấy chứng nhận PT: 1/2 đã ký");
    assert.equal(rvMixed.subBadges.P1324.text, "P1324: Không có");
    assert.equal(rvMixed.subBadges.P1324.tooltip, "P1324 — Giấy hẹn khám: Không có");
    assert.equal(rvMixed.subBadges.P025.text, "P025: Chưa có đơn");
    assert.equal(rvMixed.subBadges.P025.tooltip, "P025 — Đơn thuốc: Chưa có đơn");

    // Failed state + multi-item 2/2 signed (RA_VIEN)
    const rvFailed = computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      checked: true,
      failedForm: "P025",
      forms: {
        P036: { exists: true, signed: false },
        P060: { exists: true, signed: true, totalCount: 2, signedCount: 2 },
        P1324: { exists: true, signed: true },
        P025: { exists: true, signed: false },
      },
    });
    assert.equal(rvFailed.subBadges.P036.tooltip, "P036 — Giấy ra viện: Chưa ký");
    assert.equal(rvFailed.subBadges.P060.tooltip, "P060 — Giấy chứng nhận PT: 2/2 đã ký");
    assert.equal(rvFailed.subBadges.P1324.tooltip, "P1324 — Giấy hẹn khám: Đã ký");
    assert.equal(rvFailed.subBadges.P025.tooltip, "P025 — Đơn thuốc: Lỗi");

    // CHUYEN_TUYEN mode (including missing P054, unsigned P054, and computeReferralFourFormsDisplay wrapper)
    const ctMissing = computeReferralFourFormsDisplay({
      checked: true,
      forms: {
        P036: { exists: true, signed: true },
        P060: { exists: true, signed: true },
        P1324: { exists: true, signed: true },
        P054: { exists: false, signed: false },
      },
    });
    assert.deepEqual(Object.keys(ctMissing.subBadges), ["P036", "P060", "P1324", "P054"]);
    assert.equal(ctMissing.subBadges.P054.text, "P054: Chưa tạo");
    assert.equal(ctMissing.subBadges.P054.tooltip, "P054 — Giấy chuyển tuyến: Chưa tạo");

    const ctUnsigned = computeFourFormsDisplay({
      dischargeMode: DISCHARGE_MODES.CHUYEN_TUYEN,
      checked: true,
      forms: {
        P036: { exists: true, signed: true },
        P060: { exists: true, signed: true },
        P1324: { exists: true, signed: true },
        P054: { exists: true, signed: false },
      },
    });
    assert.equal(ctUnsigned.subBadges.P054.text, "P054: Chưa ký");
    assert.equal(ctUnsigned.subBadges.P054.tooltip, "P054 — Giấy chuyển tuyến: Chưa ký");
  });

  it("3. verifies loadFormLegendOpen, saveFormLegendOpen, and subscribeFormLegendOpen persistence, filtering, and graceful fallbacks", async () => {
    const { store, storage, storageOnChanged } = createMockLocalStorage();
    const runtime = { id: "test-ext-id" };

    // Default false when unset
    assert.equal(await loadFormLegendOpen({ storage, runtime }), false);

    const events = [];
    const unsubscribe = subscribeFormLegendOpen(
      (open) => events.push(open),
      { storageOnChanged, runtime }
    );

    // Ignore non-local areaName and unrelated keys
    storageOnChanged.emit({ [STORAGE_KEYS.FORM_LEGEND_OPEN]: { newValue: true } }, "sync");
    storageOnChanged.emit({ [STORAGE_KEYS.FORM_LEGEND_OPEN]: { newValue: true } }, "session");
    storageOnChanged.emit({ [STORAGE_KEYS.DISCHARGE_SETTINGS]: { newValue: {} } }, "local");
    assert.deepEqual(events, []);

    // Round-trip true / false with normalization
    assert.equal(await saveFormLegendOpen(1, { storage, runtime }), true);
    assert.equal(store.get(STORAGE_KEYS.FORM_LEGEND_OPEN), true);
    assert.equal(await loadFormLegendOpen({ storage, runtime }), true);

    assert.equal(await saveFormLegendOpen(0, { storage, runtime }), false);
    assert.equal(store.get(STORAGE_KEYS.FORM_LEGEND_OPEN), false);
    assert.equal(await loadFormLegendOpen({ storage, runtime }), false);

    assert.deepEqual(events, [true, false]);

    // Unsubscribe stops further notifications
    unsubscribe();
    await saveFormLegendOpen(true, { storage, runtime });
    assert.deepEqual(events, [true, false]);

    // Graceful fallbacks when storage/runtime are missing or throw Extension context invalidated
    assert.equal(await loadFormLegendOpen({ storage: undefined, runtime: undefined }), false);
    assert.equal(await saveFormLegendOpen(true, { storage: undefined, runtime: undefined }), true);

    const throwingStorage = {
      async get() {
        throw new Error("Extension context invalidated.");
      },
      async set() {
        throw new Error("Extension context invalidated.");
      },
    };
    assert.equal(await loadFormLegendOpen({ storage: throwingStorage, runtime }), false);
    assert.equal(await saveFormLegendOpen(true, { storage: throwingStorage, runtime }), true);

    const noopUnsub = subscribeFormLegendOpen(() => {}, {
      storageOnChanged: undefined,
      runtime: { id: undefined },
    });
    assert.doesNotThrow(() => noopUnsub());
  });

  it("4. verifies static purity of constants.js and referral-domain.js (no window/document/chrome/fetch)", () => {
    for (const fileName of ["constants.js", "referral-domain.js"]) {
      const source = fs.readFileSync(path.join(SHARED_DIR, fileName), "utf8");
      const codeOnly = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      assert.equal(
        /\b(window|document|chrome)\b/.test(codeOnly),
        false,
        `${fileName} must not contain window/document/chrome references`
      );
      assert.equal(/\bfetch\s*\(/.test(codeOnly), false, `${fileName} must not call fetch`);
    }
  });
});
