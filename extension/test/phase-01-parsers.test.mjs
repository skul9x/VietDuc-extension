import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  STORAGE_KEYS,
  SURGERY_FORM_CODE,
  SURGERY_REPORT_CODE,
} from "../src/shared/constants.js";
import { extractPatientIdFromUrl } from "../src/shared/url-parser.js";
import {
  cleanServiceName,
  parseSurgeryXmlPayload,
  selectLatestSurgeryReport,
} from "../src/shared/his-parser.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(__dirname, "..");

describe("Phase 01: Manifest V3 & Test Environment Bootstrap", () => {
  it("provides valid MV3 manifest with least-privilege permissions and scoped host_permissions", () => {
    const raw = readFileSync(resolve(EXTENSION_ROOT, "manifest.json"), "utf8");
    const manifest = JSON.parse(raw);

    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.background?.type, "module");
    assert.equal(manifest.background?.service_worker, "src/background/service-worker.js");
    assert.deepEqual(manifest.permissions, [
      "activeTab",
      "storage",
      "webRequest",
      "clipboardWrite",
    ]);
    assert.ok(!manifest.permissions.includes("tabs"));
    assert.deepEqual(manifest.host_permissions, [
      `${HIS_WEB_ORIGIN}/*`,
      `${HIS_API_ORIGIN}/*`,
      `${HIS_VDUH_ORIGIN}/*`,
      `${HIS_VDUH_API_ORIGIN}/*`,
    ]);
    assert.ok(!manifest.host_permissions.includes("<all_urls>"));
    assert.equal(manifest.content_scripts?.[0]?.run_at, "document_idle");
  });

  it("initializes chrome.* global stubs via test/setup.mjs", async () => {
    assert.ok(globalThis.chrome?.storage?.session);
    assert.ok(globalThis.chrome?.storage?.local);
    assert.ok(globalThis.chrome?.webRequest?.onSendHeaders);
    assert.ok(globalThis.chrome?.runtime?.onMessage);

    await globalThis.chrome.storage.session.set({ [STORAGE_KEYS.BEARER_TOKEN]: "test-token" });
    const stored = await globalThis.chrome.storage.session.get(STORAGE_KEYS.BEARER_TOKEN);
    assert.equal(stored[STORAGE_KEYS.BEARER_TOKEN], "test-token");
    await globalThis.chrome.storage.session.clear();
  });
});

describe("Phase 01: URL Parser (extractPatientIdFromUrl)", () => {
  it("extracts numeric nbDotDieuTriId from valid HIS patient detail URLs", () => {
    assert.equal(
      extractPatientIdFromUrl(
        "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534"
      ),
      "571534"
    );
    assert.equal(
      extractPatientIdFromUrl(
        "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534/"
      ),
      "571534"
    );
    assert.equal(
      extractPatientIdFromUrl(
        "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534?tab=phieu-in&khoaId=180#section"
      ),
      "571534"
    );
  });

  it("returns null for non-patient HIS routes, non-HIS origins, non-numeric IDs, and invalid URLs", () => {
    assert.equal(extractPatientIdFromUrl("http://10.212.1.100:2320/quan-ly-noi-tru"), null);
    assert.equal(extractPatientIdFromUrl("http://10.212.1.100:2320/login"), null);
    assert.equal(
      extractPatientIdFromUrl(
        "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/abc123"
      ),
      null
    );
    assert.equal(
      extractPatientIdFromUrl(
        "http://example.com/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/571534"
      ),
      null
    );
    assert.equal(extractPatientIdFromUrl("not-a-valid-url"), null);
    assert.equal(extractPatientIdFromUrl(""), null);
    assert.equal(extractPatientIdFromUrl(null), null);
  });
});

describe("Phase 01: phieu-in Report Selector (selectLatestSurgeryReport)", () => {
  it("picks the newest surgical report by thoiGianThucHien descending", () => {
    const payload = {
      code: 0,
      data: [
        {
          ma: "PC_TEMNB_DAN_BA",
          maBaoCao: "PC_TEMNB_DAN_BA",
          dsSoPhieu: [{ soPhieu: "571534", dsDuongDan: ["other.xml"] }],
        },
        {
          ma: SURGERY_FORM_CODE,
          maBaoCao: SURGERY_REPORT_CODE,
          dsSoPhieu: [
            {
              maBaoCao: SURGERY_REPORT_CODE,
              maPhieu: SURGERY_FORM_CODE,
              soPhieu: "19507001",
              ten2: "[VD1]Phẫu thuật cũ",
              thoiGianThucHien: "2026-11-10T08:15:00+07:00",
              dsDuongDan: ["ky/2026-11-10/da-ky/old/phieu_phau_thuat09.04.xml"],
            },
            {
              maBaoCao: SURGERY_REPORT_CODE,
              maPhieu: SURGERY_FORM_CODE,
              soPhieu: "19507321",
              ten2: "[VD2.T]Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)",
              thoiGianThucHien: "2026-11-17T13:24:32+07:00",
              dsDuongDan: [
                "ky/2026-11-17/da-ky/36f26df7-a837-4cf7-b57b-a4fad71f86ad/phieu_phau_thuat09.04.xml",
              ],
            },
            {
              maBaoCao: SURGERY_REPORT_CODE,
              maPhieu: SURGERY_FORM_CODE,
              soPhieu: "19507110",
              ten2: "[VD1.A]Phẫu thuật giữa",
              thoiGianThucHien: "2026-11-12T10:00:00+07:00",
              dsDuongDan: ["ky/2026-11-12/da-ky/mid/phieu_phau_thuat09.04.xml"],
            },
          ],
        },
      ],
    };

    const result = selectLatestSurgeryReport(payload);
    assert.deepEqual(result, {
      xmlPath:
        "ky/2026-11-17/da-ky/36f26df7-a837-4cf7-b57b-a4fad71f86ad/phieu_phau_thuat09.04.xml",
      fallbackServiceName:
        "[VD2.T]Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)",
      thoiGianThucHien: "2026-11-17T13:24:32+07:00",
      soPhieu: "19507321",
    });
  });

  it("matches by P114 fallback and resolves dsChuKy.fileSauKy -> fileTruocKy -> ten2 fallback", () => {
    const withFileTruocKy = {
      data: [
        {
          ma: "P114",
          maBaoCao: "custom_code",
          dsSoPhieu: [
            {
              maPhieu: "P114",
              soPhieu: "2001",
              thoiGianThucHien: "2026-11-18T09:00:00+07:00",
              ten2: "[PT]Nội soi khớp gối",
              dsDuongDan: [],
              dsChuKy: [
                {
                  fileSauKy: null,
                  fileTruocKy: "ky/2026-11-18/truoc-ky/abc/phieu_phau_thuat09.04.xml",
                },
              ],
            },
          ],
        },
      ],
    };

    assert.deepEqual(selectLatestSurgeryReport(withFileTruocKy), {
      xmlPath: "ky/2026-11-18/truoc-ky/abc/phieu_phau_thuat09.04.xml",
      fallbackServiceName: "[PT]Nội soi khớp gối",
      thoiGianThucHien: "2026-11-18T09:00:00+07:00",
      soPhieu: "2001",
    });

    const withoutXml = {
      data: [
        {
          maBaoCao: SURGERY_REPORT_CODE,
          dsSoPhieu: [
            {
              soPhieu: "2002",
              thoiGianThucHien: "2026-11-19T14:00:00+07:00",
              ten2: "[PT]Mở khí quản",
            },
          ],
        },
      ],
    };

    assert.deepEqual(selectLatestSurgeryReport(withoutXml), {
      xmlPath: null,
      fallbackServiceName: "[PT]Mở khí quản",
      thoiGianThucHien: "2026-11-19T14:00:00+07:00",
      soPhieu: "2002",
    });
  });

  it("returns null when data is invalid, surgery report is missing, or dsSoPhieu is empty", () => {
    assert.equal(selectLatestSurgeryReport(null), null);
    assert.equal(selectLatestSurgeryReport({ data: [] }), null);
    assert.equal(
      selectLatestSurgeryReport({
        data: [{ maBaoCao: SURGERY_REPORT_CODE, dsSoPhieu: [] }],
      }),
      null
    );
  });
});

describe("Phase 01: Surgery XML Parser & Name Cleaner", () => {
  it("strips only the leading [code] prefix and preserves internal brackets/parentheses", () => {
    assert.equal(
      cleanServiceName(
        "[VD2.T]Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)"
      ),
      "Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)"
    );
    assert.equal(
      cleanServiceName("  [ABC.1] Phẫu thuật [nhóm A] (nội soi)  "),
      "Phẫu thuật [nhóm A] (nội soi)"
    );
    assert.equal(cleanServiceName(null), "");
  });

  it("parses <duLieuKy> JSON from standard signed HIS XML", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<data>
  <duLieuKy>{
    "chanDoan": "  Trượt đốt sống L5S1  ",
    "tenDichVu": "[VD2.T]Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)",
    "cdSauPt": "Trượt đốt sống L5S1 ổn định"
  }</duLieuKy>
  <Signature>...</Signature>
</data>`;

    const parsed = parseSurgeryXmlPayload(xml);
    assert.deepEqual(parsed, {
      chanDoan: "Trượt đốt sống L5S1",
      tenDichVu:
        "Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)",
      tenDichVuRaw:
        "[VD2.T]Cố định cột sống và hàn khớp liên thân đốt cột sống thắt lưng - cùng đường sau qua lỗ liên hợp (TLIF)",
      cdSauPt: "Trượt đốt sống L5S1 ổn định",
    });
  });

  it("supports CDATA-wrapped and XML-entity-encoded <duLieuKy> payloads", () => {
    const cdataXml = `<data><duLieuKy><![CDATA[{"chanDoan":"Viêm ruột thừa cấp","tenDichVu":"[PT1] Cắt ruột thừa nội soi &amp; rửa ổ bụng"}]]></duLieuKy></data>`;
    const cdataParsed = parseSurgeryXmlPayload(cdataXml);
    assert.equal(cdataParsed.chanDoan, "Viêm ruột thừa cấp");
    assert.equal(cdataParsed.tenDichVu, "Cắt ruột thừa nội soi &amp; rửa ổ bụng");

    const entityXml = `<data><duLieuKy>{&quot;chanDoan&quot;:&quot;Gãy xương đòn &lt;trái&gt;&quot;,&quot;tenDichVu&quot;:&quot;[PT2] Kết hợp xương đòn &amp; nẹp vít&quot;}</duLieuKy></data>`;
    const entityParsed = parseSurgeryXmlPayload(entityXml);
    assert.equal(entityParsed.chanDoan, "Gãy xương đòn <trái>");
    assert.equal(entityParsed.tenDichVu, "Kết hợp xương đòn & nẹp vít");
  });

  it("throws descriptive errors when <duLieuKy> is missing or JSON is malformed", () => {
    assert.throws(() => parseSurgeryXmlPayload(""), /non-empty string/i);
    assert.throws(() => parseSurgeryXmlPayload("<data><other/></data>"), /Missing <duLieuKy>/i);
    assert.throws(
      () => parseSurgeryXmlPayload("<data><duLieuKy>{invalid json}</duLieuKy></data>"),
      /Malformed JSON inside <duLieuKy>/i
    );
  });
});
