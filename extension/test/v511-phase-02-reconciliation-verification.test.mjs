import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXTENSION_DIR, "..");
const MANIFEST_PATH = path.join(EXTENSION_DIR, "manifest.json");
const SRC_DIR = path.join(EXTENSION_DIR, "src");
const SCRIPTS_DIR = path.join(EXTENSION_DIR, "scripts");
const TEST_DIR = path.join(EXTENSION_DIR, "test");
const DOCS_DIR = path.join(REPO_ROOT, "docs");

const NEGATIVE_ALLOWLIST_FILES = new Set([
  "v5-phase-01-multi-domain-routes-and-settings.test.mjs",
  "v511-phase-01-vduh-origin-core.test.mjs",
  "v511-phase-02-reconciliation-verification.test.mjs",
  "v511-phase-03-dist-e2e-and-static-audit.test.mjs",
]);

const ACTIVE_CHECKLISTS = [
  "CHECKLIST-muc-a-manual-verification.md",
  "CHECKLIST-v5-manual-verification.md",
  "CHECKLIST-v51-four-form-and-ui-verification.md",
  "CHECKLIST-v52-performance-profiling.md",
  "CHECKLIST-v53-muc-a-tab-and-discharge-signing.md",
  "CHECKLIST-v54-form-code-legend.md",
  "CHECKLIST-v55-top-address-auth-banner-and-inline-p205-sign.md",
  "CHECKLIST-v56-preop-prep-flows.md",
  "CHECKLIST-v57-cbm-cs-stiprol-fallback.md",
  "CHECKLIST-v58-preop-diagnosis-fallback.md",
  "CHECKLIST-v59-cement-preop-and-popup-only.md",
  "CHECKLIST-v510-performance-verification.md",
];

function walkFiles(dirPath, filterFn = () => true) {
  const results = [];
  if (!fs.existsSync(dirPath)) {
    return results;
  }
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, filterFn));
    } else if (entry.isFile() && filterFn(fullPath)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("v5.11 Phase 02: Legacy Test Suite & Manual Checklist Reconciliation", () => {
  it("1. confirms zero HIS_VDUG_ORIGIN symbol residue in manifest, src, scripts, and legacy tests", () => {
    const legacySymbol = ["HIS", "VDUG", "ORIGIN"].join("_");
    const filesToScan = [
      MANIFEST_PATH,
      ...walkFiles(SRC_DIR),
      ...walkFiles(SCRIPTS_DIR),
      ...walkFiles(TEST_DIR).filter((filePath) => !NEGATIVE_ALLOWLIST_FILES.has(path.basename(filePath))),
    ];

    const matches = [];
    for (const filePath of filesToScan) {
      const content = fs.readFileSync(filePath, "utf8");
      if (content.includes(legacySymbol)) {
        matches.push(path.relative(EXTENSION_DIR, filePath));
      }
    }

    assert.deepEqual(matches, []);
  });

  it("2. enforces test suite hygiene and negative-allowlist audit across extension/test/", () => {
    const mjsFiles = walkFiles(TEST_DIR, (filePath) => filePath.endsWith(".mjs"));
    assert.ok(mjsFiles.length >= 60, `Expected at least 60 .mjs test/fixture files, found ${mjsFiles.length}`);

    const legacyWordRegex = new RegExp("vd" + "ug", "i");
    const unexpectedMatches = [];

    for (const filePath of mjsFiles) {
      const baseName = path.basename(filePath);
      if (NEGATIVE_ALLOWLIST_FILES.has(baseName)) {
        continue;
      }
      const content = fs.readFileSync(filePath, "utf8");
      if (legacyWordRegex.test(content)) {
        unexpectedMatches.push(path.relative(EXTENSION_DIR, filePath));
      }
    }

    assert.deepEqual(unexpectedMatches, []);

    const v5Phase01Path = path.join(TEST_DIR, "v5-phase-01-multi-domain-routes-and-settings.test.mjs");
    const v5Phase01Lines = fs.readFileSync(v5Phase01Path, "utf8").split(/\r?\n/);
    const v5LegacyLines = v5Phase01Lines
      .map((line, idx) => ({ line, lineNumber: idx + 1 }))
      .filter((entry) => legacyWordRegex.test(entry.line));

    assert.equal(v5LegacyLines.length, 4, "v5-phase-01 should contain legacy domain only in 4 negative-rejection checks");
    for (const entry of v5LegacyLines) {
      assert.match(
        entry.line,
        /(resolveHisOriginContext|isAllowedHisOrigin|parseHisRoute|isAuthorizedSender)/,
        `Line ${entry.lineNumber} must be a negative-rejection assertion: ${entry.line}`
      );
      assert.doesNotMatch(entry.line, /true\b/, `Line ${entry.lineNumber} must not assert truthy acceptance`);
    }
  });

  it("3. verifies all 12 active checklists are synchronized to his.vduh.org and 10.212.1.100:2320", () => {
    const legacyWordRegex = new RegExp("vd" + "ug", "i");

    for (const filename of ACTIVE_CHECKLISTS) {
      const checklistPath = path.join(DOCS_DIR, filename);
      assert.equal(fs.existsSync(checklistPath), true, `Missing checklist: ${filename}`);

      const content = fs.readFileSync(checklistPath, "utf8");
      assert.equal(legacyWordRegex.test(content), false, `Legacy domain residue found in ${filename}`);
      assert.match(content, /his\.vduh\.org/, `${filename} must reference his.vduh.org`);
      assert.match(content, /10\.212\.1\.100:2320/, `${filename} must reference 10.212.1.100:2320`);
    }
  });

  it("4. preserves historical audit reports intact on disk", () => {
    const historicalReports = [
      path.join(DOCS_DIR, "reports", "audit_2026-12-03.md"),
      path.join(DOCS_DIR, "reports", "audit_20261207_1917.md"),
    ];

    for (const reportPath of historicalReports) {
      assert.equal(fs.existsSync(reportPath), true, `Missing historical report: ${reportPath}`);
      const content = fs.readFileSync(reportPath, "utf8");
      assert.ok(content.length > 0, `Historical report must be non-empty: ${reportPath}`);
    }
  });
});
