import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  GUIDE_PAGE_PATH,
  GUIDE_SECTION_IDS,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import { buildGuidePageUrl } from "../src/shared/ui-helpers.js";
import {
  loadGuideHintDismissed,
  loadPopupLocalPreferences,
  saveGuideHintDismissed,
  subscribeGuideHintDismissed,
} from "../src/shared/discharge-settings.js";
import {
  filterGuideEntries,
  matchesGuideQuery,
  normalizeGuideHash,
  normalizeGuideSearchText,
  tokenizeGuideQuery,
} from "../src/guide/guide-search.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, "../src");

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

function createFakeStorage(initialData = {}) {
  const data = { ...initialData };
  const getCalls = [];
  const setCalls = [];
  const listeners = new Set();

  return {
    data,
    getCalls,
    setCalls,
    storage: {
      async get(keys) {
        getCalls.push(keys);
        if (Array.isArray(keys)) {
          const out = {};
          for (const key of keys) {
            if (key in data) {
              out[key] = data[key];
            }
          }
          return out;
        }
        if (typeof keys === "string") {
          return keys in data ? { [keys]: data[keys] } : {};
        }
        return { ...data };
      },
      async set(patch) {
        setCalls.push(patch);
        const changes = {};
        for (const [key, newValue] of Object.entries(patch)) {
          changes[key] = { oldValue: data[key], newValue };
          data[key] = newValue;
        }
        for (const listener of listeners) {
          listener(changes, "local");
        }
      },
    },
    storageOnChanged: {
      addListener(listener) {
        listeners.add(listener);
      },
      removeListener(listener) {
        listeners.delete(listener);
      },
    },
    emit(changes, areaName = "local") {
      for (const listener of listeners) {
        listener(changes, areaName);
      }
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

describe("v5.19 Phase 01: Guide Constants, Preferences & Pure Search Helpers", () => {
  it("1. exports canonical GUIDE_PAGE_PATH, frozen GUIDE_SECTION_IDS, and GUIDE_HINT_DISMISSED key", () => {
    assert.strictEqual(GUIDE_PAGE_PATH, "src/guide/guide.html");
    assert.strictEqual(STORAGE_KEYS.GUIDE_HINT_DISMISSED, "guideHintDismissed");
    assert.strictEqual(Object.isFrozen(GUIDE_SECTION_IDS), true);
    assert.deepStrictEqual(GUIDE_SECTION_IDS, {
      QUICKSTART: "quickstart",
      OVERVIEW: "overview",
      TAB_DISCHARGE: "tab-discharge",
      TAB_CONSULTATION: "tab-consultation",
      SETTINGS: "settings",
      FORM_CODES: "form-codes",
      TROUBLESHOOT: "troubleshoot",
      TROUBLESHOOT_SESSION: "troubleshoot-session",
    });
    assert.throws(() => {
      GUIDE_SECTION_IDS.QUICKSTART = "mutated";
    }, TypeError);
  });

  it("2. buildGuidePageUrl() validates protocols, strips old hashes, and sanitizes fragments", () => {
    const extBase = "chrome-extension://abcdefghijklmnop/src/guide/guide.html";
    assert.strictEqual(buildGuidePageUrl(extBase), extBase);
    assert.strictEqual(buildGuidePageUrl(extBase, "quickstart"), `${extBase}#quickstart`);
    assert.strictEqual(buildGuidePageUrl(extBase, "#form-codes"), `${extBase}#form-codes`);
    assert.strictEqual(
      buildGuidePageUrl(`${extBase}#old-section`, "troubleshoot-session"),
      `${extBase}#troubleshoot-session`
    );
    assert.strictEqual(buildGuidePageUrl(`${extBase}#stale`, null), extBase);
    assert.strictEqual(buildGuidePageUrl(`${extBase}#stale`, "   "), extBase);
    assert.strictEqual(buildGuidePageUrl(`${extBase}#stale`, ""), extBase);

    // Unsafe or malformed hashes are omitted while returning the clean base URL.
    assert.strictEqual(buildGuidePageUrl(extBase, 'foo" onclick=x'), extBase);
    assert.strictEqual(buildGuidePageUrl(extBase, "has space"), extBase);
    assert.strictEqual(buildGuidePageUrl(extBase, "bad/path"), extBase);
    assert.strictEqual(buildGuidePageUrl(extBase, "xss<script>"), extBase);

    // http and https origins are permitted.
    assert.strictEqual(
      buildGuidePageUrl("https://his.vduh.org/guide.html#old", "overview"),
      "https://his.vduh.org/guide.html#overview"
    );
    assert.strictEqual(
      buildGuidePageUrl("http://10.212.1.100:2320/guide.html", "settings"),
      "http://10.212.1.100:2320/guide.html#settings"
    );

    // Disallowed protocols and invalid inputs return null.
    assert.strictEqual(buildGuidePageUrl("javascript:alert(1)"), null);
    assert.strictEqual(buildGuidePageUrl("javascript:alert(1)", "quickstart"), null);
    assert.strictEqual(buildGuidePageUrl("data:text/html,<script>alert(1)</script>"), null);
    assert.strictEqual(buildGuidePageUrl("file:///C:/guide.html"), null);
    assert.strictEqual(buildGuidePageUrl("not-a-valid-url"), null);
    assert.strictEqual(buildGuidePageUrl(""), null);
    assert.strictEqual(buildGuidePageUrl("   "), null);
    assert.strictEqual(buildGuidePageUrl(null), null);
    assert.strictEqual(buildGuidePageUrl(undefined), null);
    assert.strictEqual(buildGuidePageUrl(12345), null);
  });

  it("3. loadPopupLocalPreferences() batches 3 keys in 1 IPC and handles fallbacks safely", async () => {
    const validRuntime = { id: "ext-test-id" };

    // Unset keys -> defaults to false
    const emptyFake = createFakeStorage({});
    const emptyPrefs = await loadPopupLocalPreferences({
      storage: emptyFake.storage,
      runtime: validRuntime,
    });
    assert.strictEqual(emptyFake.getCalls.length, 1);
    assert.deepStrictEqual(emptyFake.getCalls[0], [
      STORAGE_KEYS.DISCHARGE_SETTINGS,
      STORAGE_KEYS.FORM_LEGEND_OPEN,
      STORAGE_KEYS.GUIDE_HINT_DISMISSED,
    ]);
    assert.deepStrictEqual(emptyPrefs, {
      settings: { ...DEFAULT_DISCHARGE_SETTINGS },
      formLegendOpen: false,
      guideHintDismissed: false,
    });

    // Persisted true values
    const setFake = createFakeStorage({
      [STORAGE_KEYS.FORM_LEGEND_OPEN]: true,
      [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: true,
    });
    const setPrefs = await loadPopupLocalPreferences({
      storage: setFake.storage,
      runtime: validRuntime,
    });
    assert.strictEqual(setFake.getCalls.length, 1);
    assert.strictEqual(setPrefs.formLegendOpen, true);
    assert.strictEqual(setPrefs.guideHintDismissed, true);

    // Invalidated runtime -> zero storage calls, safe defaults
    const invalidFake = createFakeStorage({ [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: true });
    const invalidPrefs = await loadPopupLocalPreferences({
      storage: invalidFake.storage,
      runtime: null,
    });
    assert.strictEqual(invalidFake.getCalls.length, 0);
    assert.deepStrictEqual(invalidPrefs, {
      settings: { ...DEFAULT_DISCHARGE_SETTINGS },
      formLegendOpen: false,
      guideHintDismissed: false,
    });

    // Thrown/rejected storage.get -> safe defaults
    const throwingPrefs = await loadPopupLocalPreferences({
      storage: {
        async get() {
          throw new Error("Storage unavailable");
        },
      },
      runtime: validRuntime,
    });
    assert.deepStrictEqual(throwingPrefs, {
      settings: { ...DEFAULT_DISCHARGE_SETTINGS },
      formLegendOpen: false,
      guideHintDismissed: false,
    });
  });

  it("4. loadGuideHintDismissed, saveGuideHintDismissed, and subscribeGuideHintDismissed work cleanly", async () => {
    const validRuntime = { id: "ext-test-id" };
    const fake = createFakeStorage({});

    assert.strictEqual(
      await loadGuideHintDismissed({ storage: fake.storage, runtime: validRuntime }),
      false
    );

    const events = [];
    const unsubscribe = subscribeGuideHintDismissed(
      (value) => events.push(value),
      { storageOnChanged: fake.storageOnChanged, runtime: validRuntime }
    );
    assert.strictEqual(fake.listenerCount(), 1);

    // Non-local area changes and unrelated keys must be ignored.
    fake.emit({ [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: { newValue: true } }, "sync");
    fake.emit({ [STORAGE_KEYS.FORM_LEGEND_OPEN]: { newValue: true } }, "local");
    assert.deepStrictEqual(events, []);

    // Persist truthy value via saveGuideHintDismissed
    const savedTrue = await saveGuideHintDismissed(1, {
      storage: fake.storage,
      runtime: validRuntime,
    });
    assert.strictEqual(savedTrue, true);
    assert.deepStrictEqual(fake.setCalls.at(-1), { [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: true });
    assert.strictEqual(
      await loadGuideHintDismissed({ storage: fake.storage, runtime: validRuntime }),
      true
    );
    assert.deepStrictEqual(events, [true]);

    // Persist false value
    const savedFalse = await saveGuideHintDismissed(false, {
      storage: fake.storage,
      runtime: validRuntime,
    });
    assert.strictEqual(savedFalse, false);
    assert.deepStrictEqual(events, [true, false]);

    // After unsubscribe, listener is detached and stops firing.
    unsubscribe();
    assert.strictEqual(fake.listenerCount(), 0);
    fake.emit({ [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: { newValue: true } }, "local");
    assert.deepStrictEqual(events, [true, false]);

    // Invalidated runtime and write error safety
    assert.strictEqual(
      await loadGuideHintDismissed({ storage: fake.storage, runtime: null }),
      false
    );
    assert.strictEqual(
      await saveGuideHintDismissed(true, {
        storage: {
          async set() {
            throw new Error("Extension context invalidated");
          },
        },
        runtime: validRuntime,
      }),
      true
    );
    const noopUnsub = subscribeGuideHintDismissed(() => {}, {
      storageOnChanged: fake.storageOnChanged,
      runtime: null,
    });
    assert.strictEqual(typeof noopUnsub, "function");
    noopUnsub();
  });

  it("5. guide-search.js handles Vietnamese diacritics, đ/Đ, AND matching, filtering, and hashes", () => {
    assert.strictEqual(normalizeGuideSearchText("Bơm xi măng Đau lưng"), "bom xi mang dau lung");
    assert.strictEqual(normalizeGuideSearchText("  Chế   độ\n\tRa   viện  "), "che do ra vien");
    assert.strictEqual(normalizeGuideSearchText(""), "");
    assert.strictEqual(normalizeGuideSearchText("   "), "");
    assert.strictEqual(normalizeGuideSearchText(null), "");
    assert.strictEqual(normalizeGuideSearchText(undefined), "");

    assert.deepStrictEqual(
      tokenizeGuideQuery("  P036   chờ  p036  C1  "),
      ["p036", "cho", "c1"]
    );
    assert.deepStrictEqual(tokenizeGuideQuery("   "), []);

    // Multi-token AND semantics regardless of order or diacritics
    assert.strictEqual(
      matchesGuideQuery("P036 đang chờ ký số C1", "p036 cho c1"),
      true
    );
    assert.strictEqual(
      matchesGuideQuery("P036 đang chờ ký số C1", ["c1", "p036", "dang"]),
      true
    );
    assert.strictEqual(
      matchesGuideQuery("P036 đang chờ ký số C1", "p036 p088"),
      false
    );
    assert.strictEqual(matchesGuideQuery("Anything", ""), true);
    assert.strictEqual(matchesGuideQuery("", "p036"), false);

    // filterGuideEntries active and inactive states
    const entries = [
      { id: "sec-1", text: "Bơm xi măng Không Agatop/Stiprol P088" },
      { id: "sec-2", text: "Hàng đợi P036 P060 đang chờ ký số C1" },
      { id: "sec-3", text: "Mất phiên đăng nhập F5 tải lại HIS" },
      { id: "", text: "Invalid entry should be ignored" },
    ];

    const inactive = filterGuideEntries(entries, "   ");
    assert.strictEqual(inactive.active, false);
    assert.deepStrictEqual(inactive.tokens, []);
    assert.strictEqual(inactive.totalCount, 3);
    assert.strictEqual(inactive.matchedCount, 3);
    assert.deepStrictEqual(Array.from(inactive.matchedIds), ["sec-1", "sec-2", "sec-3"]);

    const active = filterGuideEntries(entries, "cho c1 p036");
    assert.strictEqual(active.active, true);
    assert.deepStrictEqual(active.tokens, ["cho", "c1", "p036"]);
    assert.strictEqual(active.totalCount, 3);
    assert.strictEqual(active.matchedCount, 1);
    assert.deepStrictEqual(Array.from(active.matchedIds), ["sec-2"]);

    const emptyMatch = filterGuideEntries(entries, "khong ton tai");
    assert.strictEqual(emptyMatch.active, true);
    assert.strictEqual(emptyMatch.totalCount, 3);
    assert.strictEqual(emptyMatch.matchedCount, 0);
    assert.strictEqual(emptyMatch.matchedIds.size, 0);

    // normalizeGuideHash edge cases
    assert.strictEqual(normalizeGuideHash("#Troubleshoot-Session"), "troubleshoot-session");
    assert.strictEqual(normalizeGuideHash("  ##Form-Codes  "), "form-codes");
    assert.strictEqual(normalizeGuideHash("#bad!"), "");
    assert.strictEqual(normalizeGuideHash("has space"), "");
    assert.strictEqual(normalizeGuideHash(""), "");
    assert.strictEqual(normalizeGuideHash(null), "");
  });

  it("6. enforces static purity, ui-helpers import boundary, and zero popup.js search coupling", () => {
    const guideSearchCode = stripComments(
      fs.readFileSync(path.join(SRC_DIR, "guide/guide-search.js"), "utf8")
    );
    for (const forbidden of [
      /\bwindow\b/,
      /\bdocument\b/,
      /\bchrome\./,
      /\.toISOString\s*\(/,
      /\binnerHTML\b/,
    ]) {
      assert.doesNotMatch(
        guideSearchCode,
        forbidden,
        `guide-search.js must not contain ${forbidden}`
      );
    }
    assert.deepStrictEqual(extractStaticImportSpecifiers(guideSearchCode), []);

    const uiHelpersCode = fs.readFileSync(path.join(SRC_DIR, "shared/ui-helpers.js"), "utf8");
    const uiImports = extractStaticImportSpecifiers(uiHelpersCode).sort();
    assert.deepStrictEqual(uiImports, ["./constants.js", "./url-parser.js"]);
    for (const forbidden of [
      /\bwindow\b/,
      /\bdocument\b/,
      /\bchrome\./,
      /\.toISOString\s*\(/,
      /\binnerHTML\b/,
    ]) {
      assert.doesNotMatch(
        stripComments(uiHelpersCode),
        forbidden,
        `ui-helpers.js must not contain ${forbidden}`
      );
    }

    const constantsCode = stripComments(
      fs.readFileSync(path.join(SRC_DIR, "shared/constants.js"), "utf8")
    );
    for (const forbidden of [
      /\bwindow\b/,
      /\bdocument\b/,
      /\bchrome\./,
      /\.toISOString\s*\(/,
      /\binnerHTML\b/,
    ]) {
      assert.doesNotMatch(
        constantsCode,
        forbidden,
        `constants.js must not contain ${forbidden}`
      );
    }

    const popupCode = fs.readFileSync(path.join(SRC_DIR, "popup/popup.js"), "utf8");
    assert.doesNotMatch(
      popupCode,
      /guide-search/,
      "popup.js must never import guide-search.js"
    );
  });
});
