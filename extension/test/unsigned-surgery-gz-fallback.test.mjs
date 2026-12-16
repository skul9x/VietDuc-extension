import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";

import {
  HIS_API_ORIGIN,
  STORAGE_KEYS,
  SURGERY_FORM_CODE,
  SURGERY_REPORT_CODE,
} from "../src/shared/constants.js";
import {
  parseSurgeryJsonPayload,
  parseSurgeryXmlPayload,
  parseSurgeryXmlWithMeta,
  selectLatestSurgeryReport,
  selectSurgeryReports,
} from "../src/shared/his-parser.js";
import { buildDischargePayload } from "../src/shared/discharge-domain.js";
import { fetchLatestSurgery } from "../src/background/his-api-service.js";

function createSessionStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  const removedKeys = [];
  return {
    removedKeys,
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(map.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (map.has(k)) {
          out[k] = map.get(k);
        }
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items ?? {})) {
        map.set(k, v);
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        removedKeys.push(k);
        map.delete(k);
      }
    },
  };
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function gzipResponse(payload, status = 200) {
  const json = typeof payload === "string" ? payload : JSON.stringify(payload);
  const gz = zlib.gzipSync(Buffer.from(json, "utf8"));
  return new Response(gz, {
    status,
    headers: { "Content-Type": "application/octet-stream" },
  });
}

describe("Unsigned P114 Surgery Report (.gz) & Parent Resolution", () => {
  it("selectSurgeryReports sorts P114 entries descending and preserves selectLatestSurgeryReport", () => {
    const payload = {
      data: [
        {
          ma: SURGERY_FORM_CODE,
          maBaoCao: SURGERY_REPORT_CODE,
          dsSoPhieu: [
            {
              soPhieu: "21337381",
              thoiGianThucHien: "2026-12-16T09:00:00+07:00",
              ten2: "[VD2.T]Phẫu thuật lấy đĩa đệm, ghép xương và cố định cột sống cổ (ACDF)",
            },
            {
              soPhieu: "21360359",
              thoiGianThucHien: "2026-12-16T09:33:06+07:00",
              ten2: "[VD2]Phẫu thuật cắt thân đốt sống, ghép xương và cố định cột sống cổ (ACCF)",
            },
          ],
        },
      ],
    };

    const reports = selectSurgeryReports(payload);
    assert.equal(reports.length, 2);
    assert.equal(reports[0].soPhieu, "21360359");
    assert.equal(reports[1].soPhieu, "21337381");
    assert.deepEqual(selectLatestSurgeryReport(payload), reports[0]);
  });

  it("parseSurgeryJsonPayload & parseSurgeryXmlWithMeta extract chiDinhTuDichVuId while parseSurgeryXmlPayload stays 4 keys", () => {
    const jsonText = JSON.stringify({
      chanDoan: "  HẸP ỐNG SỐNG C34 C56 C45 ",
      tenDichVu: "[VD2.T]Phẫu thuật lấy đĩa đệm, ghép xương và cố định cột sống cổ (ACDF)",
      cdSauPt: null,
      chiDinhTuDichVuId: 21337381,
    });
    assert.deepEqual(parseSurgeryJsonPayload(jsonText), {
      chanDoan: "HẸP ỐNG SỐNG C34 C56 C45",
      tenDichVu: "Phẫu thuật lấy đĩa đệm, ghép xương và cố định cột sống cổ (ACDF)",
      tenDichVuRaw: "[VD2.T]Phẫu thuật lấy đĩa đệm, ghép xương và cố định cột sống cổ (ACDF)",
      cdSauPt: null,
      chiDinhTuDichVuId: "21337381",
    });

    const xml = `<data><duLieuKy>${jsonText}</duLieuKy></data>`;
    const withMeta = parseSurgeryXmlWithMeta(xml);
    assert.equal(withMeta.chiDinhTuDichVuId, "21337381");

    const legacy = parseSurgeryXmlPayload(xml);
    assert.deepEqual(Object.keys(legacy).sort(), [
      "cdSauPt",
      "chanDoan",
      "tenDichVu",
      "tenDichVuRaw",
    ]);
  });

  it("fetches unsigned P114 via phieu-pt-tt + gzipped fileDuLieu and feeds buildDischargePayload", async () => {
    const storage = createSessionStorage({ [STORAGE_KEYS.BEARER_TOKEN]: "jwt-synthetic" });
    const fetchImpl = async (url) => {
      if (url.includes("/nb-dot-dieu-tri/phieu-in/")) {
        return jsonResponse({
          data: [
            {
              ma: "P114",
              maBaoCao: "phieu_phau_thuat",
              dsSoPhieu: [
                {
                  soPhieu: "900011",
                  thoiGianThucHien: "2026-12-16T09:00:00+07:00",
                  ten2: "[VD2.T]Phẫu thuật lấy đĩa đệm, ghép xương và cố định cột sống cổ (ACDF)",
                  trangThai: 0,
                },
              ],
            },
          ],
        });
      }
      if (url.endsWith("/pt-tt/phieu-pt-tt/900011")) {
        return jsonResponse({
          code: 0,
          data: {
            soPhieu: "900011",
            fileDuLieu: "dl-bao-cao/2026-12-16/unsigned-report.gz",
          },
        });
      }
      if (url.endsWith("/api/his/v1/files/dl-bao-cao/2026-12-16/unsigned-report.gz")) {
        return gzipResponse({
          chanDoan: "HẸP ỐNG SỐNG C34 C56 C45",
          tenDichVu: "[VD2.T]Phẫu thuật lấy đĩa đệm, ghép xương và cố định cột sống cổ (ACDF)",
          cdSauPt: null,
          chiDinhTuDichVuId: 1330789,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await fetchLatestSurgery("528512", { storage, fetchImpl });
    assert.equal(res.ok, true);
    assert.deepEqual(res.data, {
      chanDoan: "HẸP ỐNG SỐNG C34 C56 C45",
      tenDichVu: "Phẫu thuật lấy đĩa đệm, ghép xương và cố định cột sống cổ (ACDF)",
      tenDichVuRaw: "[VD2.T]Phẫu thuật lấy đĩa đệm, ghép xương và cố định cột sống cổ (ACDF)",
      thoiGianThucHien: "2026-12-16T09:00:00+07:00",
      soPhieu: "900011",
      source: "phieu_pt_tt_gz",
    });

    const discharge = buildDischargePayload(res.data, { templateCase: "co" });
    assert.equal(discharge.ok, true);
    assert.equal(discharge.fields.length, 14);
    assert.equal(discharge.normalizedDiagnosis, "HẸP ỐNG SỐNG C34 C56 C45");
  });

  it("walks chiDinhTuDichVuId from supplementary ACCF child surgery to primary ACDF parent surgery", async () => {
    const storage = createSessionStorage({ [STORAGE_KEYS.BEARER_TOKEN]: "jwt-synthetic" });
    const fetchImpl = async (url) => {
      if (url.includes("/nb-dot-dieu-tri/phieu-in/")) {
        return jsonResponse({
          data: [
            {
              ma: "P114",
              maBaoCao: "phieu_phau_thuat",
              dsSoPhieu: [
                {
                  soPhieu: "21337381",
                  thoiGianThucHien: "2026-12-16T09:00:00+07:00",
                  ten2: "[VD2.T]Phẫu thuật lấy đĩa đệm, ghép xương và cố định cột sống cổ (ACDF)",
                  trangThai: 0,
                },
                {
                  soPhieu: "21360359",
                  thoiGianThucHien: "2026-12-16T09:33:06+07:00",
                  ten2: "[VD2]Phẫu thuật cắt thân đốt sống, ghép xương và cố định cột sống cổ (ACCF)",
                  trangThai: 0,
                },
              ],
            },
          ],
        });
      }
      if (url.endsWith("/pt-tt/phieu-pt-tt/21360359")) {
        return jsonResponse({
          code: 0,
          data: { fileDuLieu: "dl-bao-cao/2026-12-16/child-accf.gz" },
        });
      }
      if (url.endsWith("/api/his/v1/files/dl-bao-cao/2026-12-16/child-accf.gz")) {
        return gzipResponse({
          chanDoan: "HẸP ỐNG SỐNG C34 C45 C56",
          tenDichVu: "[VD2]Phẫu thuật cắt thân đốt sống, ghép xương và cố định cột sống cổ (ACCF)",
          chiDinhTuDichVuId: 21337381,
        });
      }
      if (url.endsWith("/pt-tt/phieu-pt-tt/21337381")) {
        return jsonResponse({
          code: 0,
          data: { fileDuLieu: "dl-bao-cao/2026-12-16/parent-acdf.gz" },
        });
      }
      if (url.endsWith("/api/his/v1/files/dl-bao-cao/2026-12-16/parent-acdf.gz")) {
        return gzipResponse({
          chanDoan: "HẸP ỐNG SỐNG C34 C56 C45",
          tenDichVu: "[VD2.T]Phẫu thuật lấy đĩa đệm, ghép xương và cố định cột sống cổ (ACDF)",
          chiDinhTuDichVuId: 1330789,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await fetchLatestSurgery("528512", { storage, fetchImpl });
    assert.equal(res.ok, true);
    assert.equal(res.data.soPhieu, "21337381");
    assert.equal(res.data.chanDoan, "HẸP ỐNG SỐNG C34 C56 C45");
    assert.equal(
      res.data.tenDichVu,
      "Phẫu thuật lấy đĩa đệm, ghép xương và cố định cột sống cổ (ACDF)"
    );
    assert.equal(res.data.source, "phieu_pt_tt_gz");
  });

  it("handles parent cycles safely and keeps child when parent lacks chanDoan", async () => {
    const storage = createSessionStorage({ [STORAGE_KEYS.BEARER_TOKEN]: "jwt-synthetic" });

    // Cycle A <-> B
    const cycleRes = await fetchLatestSurgery("528512", {
      storage,
      fetchImpl: async (url) => {
        if (url.includes("/phieu-in/")) {
          return jsonResponse({
            data: [
              {
                ma: "P114",
                dsSoPhieu: [
                  { soPhieu: "1001", thoiGianThucHien: "2026-12-16T09:00:00+07:00" },
                  { soPhieu: "1002", thoiGianThucHien: "2026-12-16T10:00:00+07:00" },
                ],
              },
            ],
          });
        }
        if (url.endsWith("/phieu-pt-tt/1002")) {
          return jsonResponse({ data: { fileDuLieu: "dl/1002.gz" } });
        }
        if (url.endsWith("/dl/1002.gz")) {
          return gzipResponse({ chanDoan: "Chẩn đoán 1002", tenDichVu: "[A] PT 1002", chiDinhTuDichVuId: 1001 });
        }
        if (url.endsWith("/phieu-pt-tt/1001")) {
          return jsonResponse({ data: { fileDuLieu: "dl/1001.gz" } });
        }
        if (url.endsWith("/dl/1001.gz")) {
          return gzipResponse({ chanDoan: "Chẩn đoán 1001", tenDichVu: "[A] PT 1001", chiDinhTuDichVuId: 1002 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    assert.equal(cycleRes.ok, true);
    assert.equal(cycleRes.data.soPhieu, "1001");

    // Parent lacks chanDoan -> keep child
    const keepChildRes = await fetchLatestSurgery("528512", {
      storage,
      fetchImpl: async (url) => {
        if (url.includes("/phieu-in/")) {
          return jsonResponse({
            data: [
              {
                ma: "P114",
                dsSoPhieu: [
                  { soPhieu: "1001", thoiGianThucHien: "2026-12-16T09:00:00+07:00" },
                  { soPhieu: "1002", thoiGianThucHien: "2026-12-16T10:00:00+07:00" },
                ],
              },
            ],
          });
        }
        if (url.endsWith("/phieu-pt-tt/1002")) {
          return jsonResponse({ data: { fileDuLieu: "dl/1002.gz" } });
        }
        if (url.endsWith("/dl/1002.gz")) {
          return gzipResponse({ chanDoan: "Chẩn đoán con", tenDichVu: "[A] PT con", chiDinhTuDichVuId: 1001 });
        }
        if (url.endsWith("/phieu-pt-tt/1001")) {
          return jsonResponse({ data: { fileDuLieu: "dl/1001.gz" } });
        }
        if (url.endsWith("/dl/1001.gz")) {
          return gzipResponse({ chanDoan: "   ", tenDichVu: "[A] PT cha", chiDinhTuDichVuId: 999 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    assert.equal(keepChildRes.ok, true);
    assert.equal(keepChildRes.data.soPhieu, "1002");
    assert.equal(keepChildRes.data.chanDoan, "Chẩn đoán con");
  });

  it("keeps newest surgery when independent multi-surgery references a treatment sheet ID, and falls back to older when newest lacks chanDoan", async () => {
    const storage = createSessionStorage({ [STORAGE_KEYS.BEARER_TOKEN]: "jwt-synthetic" });

    let calledOld = false;
    const indepRes = await fetchLatestSurgery("528512", {
      storage,
      fetchImpl: async (url) => {
        if (url.includes("/phieu-in/")) {
          return jsonResponse({
            data: [
              {
                ma: "P114",
                dsSoPhieu: [
                  { soPhieu: "2001", thoiGianThucHien: "2026-12-10T09:00:00+07:00" },
                  { soPhieu: "2002", thoiGianThucHien: "2026-12-16T09:00:00+07:00" },
                ],
              },
            ],
          });
        }
        if (url.endsWith("/phieu-pt-tt/2002")) {
          return jsonResponse({ data: { fileDuLieu: "dl/2002.gz" } });
        }
        if (url.endsWith("/dl/2002.gz")) {
          return gzipResponse({ chanDoan: "CĐ mới", tenDichVu: "[VD] PT mới", chiDinhTuDichVuId: 888888 });
        }
        if (url.includes("2001")) {
          calledOld = true;
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    assert.equal(indepRes.ok, true);
    assert.equal(indepRes.data.soPhieu, "2002");
    assert.equal(calledOld, false);

    // Fallback to older when newest lacks chanDoan
    const olderFallbackRes = await fetchLatestSurgery("528512", {
      storage,
      fetchImpl: async (url) => {
        if (url.includes("/phieu-in/")) {
          return jsonResponse({
            data: [
              {
                ma: "P114",
                dsSoPhieu: [
                  { soPhieu: "2001", thoiGianThucHien: "2026-12-10T09:00:00+07:00", dsDuongDan: ["ky/2001.xml"] },
                  { soPhieu: "2002", thoiGianThucHien: "2026-12-16T09:00:00+07:00", ten2: "[VD] PT rỗng" },
                ],
              },
            ],
          });
        }
        if (url.endsWith("/phieu-pt-tt/2002")) {
          return jsonResponse({ data: { fileDuLieu: null } });
        }
        if (url.endsWith("/files/ky/2001.xml")) {
          return new Response(`<data><duLieuKy>{"chanDoan":"CĐ cũ","tenDichVu":"[VD] PT cũ"}</duLieuKy></data>`, { status: 200 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    assert.equal(olderFallbackRes.ok, true);
    assert.equal(olderFallbackRes.data.soPhieu, "2001");
    assert.equal(olderFallbackRes.data.chanDoan, "CĐ cũ");
    assert.equal(olderFallbackRes.data.source, "xml");
  });

  it("handles plain UTF-8 fileDuLieu, malformed gz fallback, HTTP 403 non-eviction, and HTTP 401 eviction", async () => {
    const storage = createSessionStorage({ [STORAGE_KEYS.BEARER_TOKEN]: "jwt-synthetic" });

    // Plain UTF-8 JSON fileDuLieu
    const plainRes = await fetchLatestSurgery("528512", {
      storage,
      fetchImpl: async (url) => {
        if (url.includes("/phieu-in/")) {
          return jsonResponse({
            data: [{ ma: "P114", dsSoPhieu: [{ soPhieu: "3001", thoiGianThucHien: "2026-12-16T09:00:00+07:00" }] }],
          });
        }
        if (url.endsWith("/phieu-pt-tt/3001")) {
          return jsonResponse({ data: { fileDuLieu: "dl/3001.json" } });
        }
        if (url.endsWith("/files/dl/3001.json")) {
          return jsonResponse({ chanDoan: "CĐ plain UTF-8", tenDichVu: "[VD] PT plain" });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    assert.equal(plainRes.ok, true);
    assert.equal(plainRes.data.chanDoan, "CĐ plain UTF-8");
    assert.equal(plainRes.data.source, "phieu_pt_tt_gz");

    // Malformed gz -> phieu_in_fallback
    const badGzRes = await fetchLatestSurgery("528512", {
      storage,
      fetchImpl: async (url) => {
        if (url.includes("/phieu-in/")) {
          return jsonResponse({
            data: [{ ma: "P114", dsSoPhieu: [{ soPhieu: "3002", thoiGianThucHien: "2026-12-16T09:00:00+07:00", ten2: "[VD] Fallback PT" }] }],
          });
        }
        if (url.endsWith("/phieu-pt-tt/3002")) {
          return jsonResponse({ data: { fileDuLieu: "dl/bad.gz" } });
        }
        if (url.endsWith("/files/dl/bad.gz")) {
          return new Response(new Uint8Array([0x1f, 0x8b, 0xff, 0x00, 0x01]), { status: 200 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    assert.equal(badGzRes.ok, true);
    assert.equal(badGzRes.data.source, "phieu_in_fallback");
    assert.equal(badGzRes.data.chanDoan, null);
    assert.equal(badGzRes.data.tenDichVu, "Fallback PT");

    // HTTP 403 on phieu-pt-tt or gz -> fallback WITHOUT evicting token
    const forbiddenRes = await fetchLatestSurgery("528512", {
      storage,
      fetchImpl: async (url) => {
        if (url.includes("/phieu-in/")) {
          return jsonResponse({
            data: [{ ma: "P114", dsSoPhieu: [{ soPhieu: "3003", thoiGianThucHien: "2026-12-16T09:00:00+07:00", ten2: "[VD] PT 403" }] }],
          });
        }
        if (url.endsWith("/phieu-pt-tt/3003")) {
          return new Response(null, { status: 403 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    assert.equal(forbiddenRes.ok, true);
    assert.equal(forbiddenRes.data.source, "phieu_in_fallback");
    assert.equal(storage.removedKeys.length, 0);

    // HTTP 401 on gz -> evicts token & returns UNAUTHORIZED
    const unauthRes = await fetchLatestSurgery("528512", {
      storage,
      fetchImpl: async (url) => {
        if (url.includes("/phieu-in/")) {
          return jsonResponse({
            data: [{ ma: "P114", dsSoPhieu: [{ soPhieu: "3004", thoiGianThucHien: "2026-12-16T09:00:00+07:00" }] }],
          });
        }
        if (url.endsWith("/phieu-pt-tt/3004")) {
          return jsonResponse({ data: { fileDuLieu: "dl/3004.gz" } });
        }
        if (url.endsWith("/files/dl/3004.gz")) {
          return new Response(null, { status: 401 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    assert.equal(unauthRes.ok, false);
    assert.equal(unauthRes.code, "UNAUTHORIZED");
    assert.ok(storage.removedKeys.includes(STORAGE_KEYS.BEARER_TOKEN));
  });
});
