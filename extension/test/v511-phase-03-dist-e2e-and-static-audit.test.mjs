import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildExtension, validateDistBundle } from "../scripts/build.mjs";
import {
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_REPORT_CODE,
  COVER_SHEET_REPORT_ID,
  DISCHARGE_MODES,
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_A_FORM_CODE,
  MUC_B_FORM_CODE,
  MUC_B_REPORT_CODE,
  MUC_B_REPORT_ID,
  REFERRAL_FORM_CODE,
  REFERRAL_REPORT_CODE,
  REFERRAL_REPORT_ID,
  SURGERY_FORM_CODE,
  SURGERY_REPORT_CODE,
} from "../src/shared/constants.js";
import {
  captureBearerFromHeaders,
  clearBearerToken,
  createMessageHandler,
  readBearerToken,
} from "../src/background/his-api-service.js";
import { copyTextToClipboard } from "../src/content/clipboard.js";
import { parseHisRoute, resolveHisOriginContext } from "../src/shared/url-parser.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EXTENSION_ROOT, "..");

function createFakeJwt({
  nhanVienId = 1001,
  ma = "VD01001",
  ten = "BS Test",
  exp = Math.floor(Date.now() / 1000) + 3600,
} = {}) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ nhanVienId, ma, ten, exp })}.sig`;
}

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(store.entries());
      }
      const list = Array.isArray(keys)
        ? keys
        : typeof keys === "string"
          ? [keys]
          : Object.keys(keys);
      const out = {};
      for (const k of list) {
        if (store.has(k)) {
          out[k] = store.get(k);
        }
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj || {})) {
        store.set(k, v);
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        store.delete(k);
      }
    },
  };
}

function walkFilesRecursive(dirPath) {
  const files = [];
  if (!fs.existsSync(dirPath)) {
    return files;
  }
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFilesRecursive(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

function assertDistBundleAudit(dirPath) {
  const validation = validateDistBundle(dirPath);
  assert.ok(validation.manifestTargetsChecked >= 9);
  assert.ok(validation.contentFilesChecked >= 3);
  assert.ok(validation.totalFilesScanned >= 5);

  const manifest = JSON.parse(fs.readFileSync(path.join(dirPath, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, [
    "activeTab",
    "storage",
    "webRequest",
    "clipboardWrite",
  ]);
  assert.deepEqual(manifest.host_permissions, [
    "http://10.212.1.100:2320/*",
    "http://10.212.1.100:2301/*",
    "https://his.vduh.org/*",
    "https://api-his.vduh.org/*",
  ]);
  assert.deepEqual(manifest.content_scripts[0].matches, [
    "http://10.212.1.100:2320/*",
    "https://his.vduh.org/*",
  ]);
  assert.deepEqual(manifest.web_accessible_resources[0].matches, [
    "http://10.212.1.100:2320/*",
    "https://his.vduh.org/*",
  ]);

  const swCode = fs.readFileSync(path.join(dirPath, "src/background/service-worker.js"), "utf8");
  assert.equal(swCode.includes("https://his.vduh.org"), true);
  assert.equal(swCode.includes("https://api-his.vduh.org"), true);
  assert.equal(/\bimport\s*\(/.test(swCode), false);
  assert.equal(/\bfrom\s*["']\.\.?\//.test(swCode), false);

  const popupCode = fs.readFileSync(path.join(dirPath, "src/popup/popup.js"), "utf8");
  assert.equal(popupCode.includes("https://his.vduh.org"), true);
  assert.equal(/\bfrom\s*["']\.\.?\//.test(popupCode), false);

  const legacyWordRegex = /vdug/i;
  const bundleFiles = walkFilesRecursive(dirPath).filter((filePath) =>
    /\.(?:js|json|html)$/i.test(filePath)
  );
  assert.ok(bundleFiles.length >= 5);

  const offending = [];
  for (const filePath of bundleFiles) {
    const content = fs.readFileSync(filePath, "utf8");
    if (legacyWordRegex.test(content)) {
      offending.push(path.relative(dirPath, filePath));
    }
  }
  assert.deepEqual(offending, []);
}

describe("v5.11 Phase 03: Production esbuild Bundle, Dual-Origin E2E Replay & Static Audit", () => {
  it("1. validates isolated esbuild MV3 bundle and built extension/dist/ with zero vdug residue", async () => {
    const tmpOutDir = fs.mkdtempSync(path.join(os.tmpdir(), "his-v511-dist-"));
    try {
      const result = await buildExtension({
        outDir: tmpOutDir,
        minify: true,
        writeMetafile: false,
      });
      assert.equal(result.outDir, tmpOutDir);
      assertDistBundleAudit(tmpOutDir);

      const repoDistDir = path.join(EXTENSION_ROOT, "dist");
      if (fs.existsSync(repoDistDir)) {
        assertDistBundleAudit(repoDistDir);
      }
    } finally {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  it("2. replays concurrent dual-origin Service Worker sessions (:2320/:2301 vs https://his.vduh.org) with strict isolation", async () => {
    const storage = createMemoryStorage();
    const lanJwt = createFakeJwt({
      nhanVienId: 1001,
      ma: "VD01001",
      ten: "BS Nội Bộ",
    });
    const vduhJwt = createFakeJwt({
      nhanVienId: 2002,
      ma: "VD02002",
      ten: "BS Ngoài Viện",
    });

    assert.equal(
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${lanJwt}` }],
        storage,
        { requestUrl: `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/ping` }
      ),
      true
    );
    assert.equal(
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: `Bearer ${vduhJwt}` }],
        storage,
        { requestUrl: `${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/ping` }
      ),
      true
    );
    assert.equal(
      await captureBearerFromHeaders(
        [{ name: "Authorization", value: "Bearer forbidden-legacy-jwt" }],
        storage,
        { requestUrl: "https://his.vdug.org/api/his/v1/nb-dot-dieu-tri/ping" }
      ),
      false
    );

    const recordedRequests = [];
    const fetchImpl = async (url, init = {}) => {
      const parsed = new URL(url);
      const authHeader =
        init.headers?.Authorization ?? init.headers?.authorization ?? "";
      recordedRequests.push({
        url,
        origin: parsed.origin,
        pathname: parsed.pathname,
        search: parsed.search,
        authorization: authHeader,
      });

      await new Promise((resolve) => setTimeout(resolve, 2));
      const isVduh = parsed.origin === HIS_VDUH_API_ORIGIN;

      if (parsed.pathname.startsWith("/api/his/v1/nb-dot-dieu-tri/phieu-in/")) {
        if (parsed.search.includes("maManHinh=001")) {
          return new Response(
            JSON.stringify({
              code: 0,
              data: [
                {
                  ma: "P036",
                  dsSoPhieu: [{ baoCaoDaInId: 301, trangThai: 10, lichSuKyId: 801 }],
                },
                {
                  ma: "P060",
                  dsSoPhieu: [{ baoCaoDaInId: 302, trangThai: 0, lichSuKyId: null, soPhieu: "26/PT" }],
                },
                {
                  ma: "P1324",
                  dsSoPhieu: [{ baoCaoDaInId: 303, trangThai: 0, lichSuKyId: null }],
                },
                {
                  ma: "P025",
                  dsSoPhieu: [{ baoCaoDaInId: 304, trangThai: 0, lichSuKyId: null, soPhieu: "26/DT" }],
                },
                {
                  ma: REFERRAL_FORM_CODE,
                  maBaoCao: REFERRAL_REPORT_CODE,
                  baoCaoId: REFERRAL_REPORT_ID,
                  dsSoPhieu: [{ baoCaoDaInId: 305, trangThai: 0, lichSuKyId: null }],
                },
              ],
            }),
            { status: 200 }
          );
        }

        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              {
                ma: SURGERY_FORM_CODE,
                maBaoCao: SURGERY_REPORT_CODE,
                dsSoPhieu: [
                  {
                    thoiGianThucHien: "2026-12-08T08:00:00",
                    soPhieu: isVduh ? "VDUH-P114" : "LAN-P114",
                    dsDuongDan: ["surgery/p114.xml"],
                  },
                ],
              },
              {
                ma: COVER_SHEET_FORM_CODE,
                maBaoCao: COVER_SHEET_REPORT_CODE,
                baoCaoId: COVER_SHEET_REPORT_ID,
                dsSoPhieu: [{ baoCaoDaInId: 1001, trangThai: 0, lichSuKyId: null }],
              },
              {
                ma: MUC_B_FORM_CODE,
                maBaoCao: MUC_B_REPORT_CODE,
                baoCaoId: MUC_B_REPORT_ID,
                dsSoPhieu: [{ baoCaoDaInId: 1002, trangThai: 0, lichSuKyId: null }],
              },
              {
                ma: MUC_A_FORM_CODE,
                dsSoPhieu: [{ baoCaoDaInId: 1003, trangThai: 0, lichSuKyId: null }],
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (parsed.pathname === "/api/his/v1/files/surgery/p114.xml") {
        const xmlPayload = JSON.stringify({
          chanDoan: isVduh ? "Thoát vị đĩa đệm VDUH" : "Hẹp ống sống LAN",
          tenDichVu: isVduh
            ? "[VD2.T] Bơm xi măng thân đốt sống"
            : "[VD1.T] Giải ép thần kinh",
        });
        return new Response(`<root><duLieuKy>${xmlPayload}</duLieuKy></root>`, { status: 200 });
      }

      if (parsed.pathname.startsWith("/api/his/v1/nb-dot-dieu-tri/noi-tru/")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              id: 587722,
              diaChi: isVduh
                ? "40 Tràng Thi, Hoàn Kiếm, Hà Nội (VDUH)"
                : "10.212.1.100 Nội viện (LAN)",
            },
          }),
          { status: 200 }
        );
      }

      if (
        parsed.pathname.startsWith("/api/his/v1/nb-benh-an-to-bia/") ||
        parsed.pathname.startsWith("/api/his/v1/nb-benh-an-muc-b/")
      ) {
        return new Response(JSON.stringify({ code: 0, data: { id: 587722, lichSuKy: null } }), {
          status: 200,
        });
      }

      if (parsed.pathname === "/api/his/v1/nb-chuyen-vien") {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              {
                id: 7001,
                soPhieu: isVduh ? "VDUH/2026/GCT" : "LAN/2026/GCT",
                vienChuyenDen: { ten: isVduh ? "BV Việt Đức (VDUH)" : "BV Bạch Mai (LAN)" },
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (parsed.pathname === "/api/his/v1/dm-nhan-vien/tong-hop") {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              {
                id: isVduh ? 2002 : 1001,
                ma: isVduh ? "VD02002" : "VD01001",
                ten: isVduh ? "BS Ngoài Viện" : "BS Nội Bộ",
                tenChucVu: "Bác sĩ",
              },
            ],
          }),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify({ code: 404, message: "Unhandled route" }), { status: 404 });
    };

    const handler = createMessageHandler({
      storage,
      fetchImpl,
      runtimeId: "test-extension-id",
    });

    const sendMsg = (message, sender) =>
      new Promise((resolve) => {
        const ret = handler(message, sender, resolve);
        assert.equal(ret, true);
      });

    const lanSender = {
      id: "test-extension-id",
      origin: HIS_WEB_ORIGIN,
      tab: { id: 11, url: `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` },
    };
    const vduhSender = {
      id: "test-extension-id",
      origin: HIS_VDUH_ORIGIN,
      tab: { id: 22, url: `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` },
    };

    const [
      lanAuth,
      vduhAuth,
      lanSurgery,
      vduhSurgery,
      lanAddress,
      vduhAddress,
      lanCover,
      vduhCover,
      lanReferral,
      vduhReferral,
      lanStaff,
      vduhStaff,
    ] = await Promise.all([
      sendMsg({ type: MESSAGE_TYPES.GET_AUTH_STATUS }, lanSender),
      sendMsg({ type: MESSAGE_TYPES.GET_AUTH_STATUS }, vduhSender),
      sendMsg({ type: MESSAGE_TYPES.GET_LATEST_SURGERY, nbDotDieuTriId: "587722" }, lanSender),
      sendMsg({ type: MESSAGE_TYPES.GET_LATEST_SURGERY, nbDotDieuTriId: "587722" }, vduhSender),
      sendMsg({ type: MESSAGE_TYPES.GET_PATIENT_ADDRESS, nbDotDieuTriId: "587722" }, lanSender),
      sendMsg({ type: MESSAGE_TYPES.GET_PATIENT_ADDRESS, nbDotDieuTriId: "587722" }, vduhSender),
      sendMsg({ type: MESSAGE_TYPES.GET_COVER_SHEET_STATUS, nbDotDieuTriId: "587722" }, lanSender),
      sendMsg({ type: MESSAGE_TYPES.GET_COVER_SHEET_STATUS, nbDotDieuTriId: "587722" }, vduhSender),
      sendMsg(
        {
          type: MESSAGE_TYPES.GET_REFERRAL_STATUS,
          nbDotDieuTriId: "587722",
          mode: DISCHARGE_MODES.CHUYEN_TUYEN,
        },
        lanSender
      ),
      sendMsg(
        {
          type: MESSAGE_TYPES.GET_REFERRAL_STATUS,
          nbDotDieuTriId: "587722",
          mode: DISCHARGE_MODES.CHUYEN_TUYEN,
        },
        vduhSender
      ),
      sendMsg({ type: MESSAGE_TYPES.GET_STAFF_DIRECTORY }, lanSender),
      sendMsg({ type: MESSAGE_TYPES.GET_STAFF_DIRECTORY }, vduhSender),
    ]);

    assert.equal(lanAuth.ok, true);
    assert.equal(lanAuth.hasToken, true);
    assert.equal(lanAuth.apiOrigin, HIS_API_ORIGIN);
    assert.equal(lanAuth.webOrigin, HIS_WEB_ORIGIN);
    assert.equal(lanAuth.signer.nhanVienId, 1001);

    assert.equal(vduhAuth.ok, true);
    assert.equal(vduhAuth.hasToken, true);
    assert.equal(vduhAuth.apiOrigin, HIS_VDUH_API_ORIGIN);
    assert.equal(vduhAuth.webOrigin, HIS_VDUH_ORIGIN);
    assert.equal(vduhAuth.signer.nhanVienId, 2002);

    assert.equal(lanSurgery.ok, true);
    assert.equal(lanSurgery.data.chanDoan, "Hẹp ống sống LAN");
    assert.equal(lanSurgery.data.tenDichVu, "Giải ép thần kinh");

    assert.equal(vduhSurgery.ok, true);
    assert.equal(vduhSurgery.data.chanDoan, "Thoát vị đĩa đệm VDUH");
    assert.equal(vduhSurgery.data.tenDichVu, "Bơm xi măng thân đốt sống");

    assert.equal(lanAddress.ok, true);
    assert.equal(lanAddress.data.patientAddress, "10.212.1.100 Nội viện (LAN)");
    assert.equal(vduhAddress.ok, true);
    assert.equal(vduhAddress.data.patientAddress, "40 Tràng Thi, Hoàn Kiếm, Hà Nội (VDUH)");

    assert.equal(lanCover.ok, true);
    assert.equal(lanCover.data.editorUrl.startsWith(HIS_WEB_ORIGIN), true);
    assert.equal(vduhCover.ok, true);
    assert.equal(vduhCover.data.editorUrl.startsWith(HIS_VDUH_ORIGIN), true);

    assert.equal(lanReferral.ok, true);
    assert.equal(lanReferral.data.hospitalName, "BV Bạch Mai (LAN)");
    assert.equal(vduhReferral.ok, true);
    assert.equal(vduhReferral.data.hospitalName, "BV Việt Đức (VDUH)");

    assert.equal(lanStaff.ok, true);
    assert.equal(lanStaff.data[0].ma, "VD01001");
    assert.equal(vduhStaff.ok, true);
    assert.equal(vduhStaff.data[0].ma, "VD02002");

    const vduhRequests = recordedRequests.filter((r) => r.authorization === `Bearer ${vduhJwt}`);
    const lanRequests = recordedRequests.filter((r) => r.authorization === `Bearer ${lanJwt}`);
    assert.ok(vduhRequests.length >= 6);
    assert.ok(lanRequests.length >= 6);
    for (const req of vduhRequests) {
      assert.equal(req.origin, HIS_VDUH_API_ORIGIN);
      assert.match(req.pathname, /^\/api\/his\/v1\//);
    }
    for (const req of lanRequests) {
      assert.equal(req.origin, HIS_API_ORIGIN);
      assert.match(req.pathname, /^\/api\/his\/v1\//);
    }

    await clearBearerToken(storage, HIS_VDUH_API_ORIGIN);
    assert.equal(await readBearerToken(storage, HIS_VDUH_API_ORIGIN), null);
    assert.equal(await readBearerToken(storage, HIS_API_ORIGIN), lanJwt);

    const postClearVduhAuth = await sendMsg({ type: MESSAGE_TYPES.GET_AUTH_STATUS }, vduhSender);
    assert.equal(postClearVduhAuth.hasToken, false);
    const postClearVduhAddr = await sendMsg(
      { type: MESSAGE_TYPES.GET_PATIENT_ADDRESS, nbDotDieuTriId: "587722" },
      vduhSender
    );
    assert.equal(postClearVduhAddr.ok, false);
    assert.equal(postClearVduhAddr.code, "NO_TOKEN");

    const postClearLanAuth = await sendMsg({ type: MESSAGE_TYPES.GET_AUTH_STATUS }, lanSender);
    assert.equal(postClearLanAuth.hasToken, true);
    assert.equal(postClearLanAuth.signer.nhanVienId, 1001);
    const postClearLanAddr = await sendMsg(
      { type: MESSAGE_TYPES.GET_PATIENT_ADDRESS, nbDotDieuTriId: "587722" },
      lanSender
    );
    assert.equal(postClearLanAddr.ok, true);

    const reqCountBeforeUnauthorized = recordedRequests.length;
    const unauthorizedOrigins = [
      "https://his.vdug.org",
      "http://his.vduh.org",
      "https://his.vduh.org.evil.com",
    ];
    for (const badOrigin of unauthorizedOrigins) {
      let response = null;
      const syncReturn = handler(
        { type: MESSAGE_TYPES.GET_PATIENT_ADDRESS, nbDotDieuTriId: "587722" },
        { id: "test-extension-id", origin: badOrigin, tab: { id: 99, url: `${badOrigin}/` } },
        (res) => {
          response = res;
        }
      );
      assert.equal(syncReturn, false);
      assert.deepEqual(response, {
        ok: false,
        code: "FORBIDDEN",
        message: "Unauthorized message sender.",
      });
    }
    assert.equal(recordedRequests.length, reqCountBeforeUnauthorized);
  });

  it("3. verifies HTTPS navigator.clipboard.writeText vs HTTP document.execCommand clipboard parity", async () => {
    const sampleAddress = "40 Tràng Thi, Hoàn Kiếm, Hà Nội";

    // A. HTTPS secure context (https://his.vduh.org) -> navigator.clipboard.writeText
    const written = [];
    let execCalled = 0;
    const httpsOk = await copyTextToClipboard(sampleAddress, {
      win: { isSecureContext: true },
      nav: {
        clipboard: {
          async writeText(text) {
            written.push(text);
          },
        },
      },
      doc: {
        createElement() {
          throw new Error("Should not create textarea when writeText succeeds");
        },
        execCommand() {
          execCalled++;
          return true;
        },
      },
    });
    assert.equal(httpsOk, true);
    assert.deepEqual(written, [sampleAddress]);
    assert.equal(execCalled, 0);

    // B. HTTPS Clipboard API rejection -> graceful fallback to execCommand
    const createFallbackDoc = (execResult = true) => {
      const appended = [];
      const removed = [];
      const execCalls = [];
      let createdEl = null;
      const doc = {
        body: {
          appendChild(node) {
            appended.push(node);
          },
        },
        createElement(tag) {
          createdEl = {
            tagName: tag.toUpperCase(),
            value: "",
            readOnly: false,
            style: {},
            attrs: new Map(),
            focused: false,
            selected: false,
            selectionRange: null,
            setAttribute(k, v) {
              this.attrs.set(k, v);
            },
            focus() {
              this.focused = true;
            },
            select() {
              this.selected = true;
            },
            setSelectionRange(start, end) {
              this.selectionRange = [start, end];
            },
            remove() {
              removed.push(this);
            },
          };
          return createdEl;
        },
        execCommand(cmd) {
          execCalls.push(cmd);
          return execResult;
        },
      };
      return { doc, appended, removed, execCalls, getCreatedEl: () => createdEl };
    };

    const fallbackEnv = createFallbackDoc(true);
    const httpsFallbackOk = await copyTextToClipboard(sampleAddress, {
      win: { isSecureContext: true },
      nav: {
        clipboard: {
          async writeText() {
            throw new Error("NotAllowedError");
          },
        },
      },
      doc: fallbackEnv.doc,
    });
    assert.equal(httpsFallbackOk, true);
    assert.deepEqual(fallbackEnv.execCalls, ["copy"]);
    assert.equal(fallbackEnv.removed.length, 1);

    // C. HTTP non-secure context (http://10.212.1.100:2320) -> document.execCommand("copy")
    let httpWriteTextCalls = 0;
    const httpEnv = createFallbackDoc(true);
    const httpOk = await copyTextToClipboard(sampleAddress, {
      win: { isSecureContext: false },
      nav: {
        clipboard: {
          async writeText() {
            httpWriteTextCalls++;
          },
        },
      },
      doc: httpEnv.doc,
    });
    assert.equal(httpOk, true);
    assert.equal(httpWriteTextCalls, 0);
    assert.deepEqual(httpEnv.execCalls, ["copy"]);
    const el = httpEnv.getCreatedEl();
    assert.equal(el.value, sampleAddress);
    assert.equal(el.readOnly, true);
    assert.equal(el.selected, true);
    assert.deepEqual(el.selectionRange, [0, sampleAddress.length]);
    assert.equal(httpEnv.appended.length, 1);
    assert.equal(httpEnv.removed.length, 1);

    // D. HTTP execCommand failure -> returns false and cleans up textarea
    const httpFailEnv = createFallbackDoc(false);
    const httpFailOk = await copyTextToClipboard(sampleAddress, {
      win: { isSecureContext: false },
      nav: {},
      doc: httpFailEnv.doc,
    });
    assert.equal(httpFailOk, false);
    assert.equal(httpFailEnv.removed.length, 1);
  });

  it("4. verifies v5.11 QA checklist, .gitignore, zero runtime deps, and fail-closed route/origin parsing", () => {
    const checklistPath = path.join(REPO_ROOT, "docs/CHECKLIST-v511-his-vduh-domain-verification.md");
    assert.equal(fs.existsSync(checklistPath), true);
    assert.ok(fs.statSync(checklistPath).size > 500);

    const checklist = fs.readFileSync(checklistPath, "utf8");
    assert.match(checklist, /10\.212\.1\.100:2320/);
    assert.match(checklist, /https:\/\/his\.vduh\.org/);
    assert.match(checklist, /chrome:\/\/extensions/);
    assert.match(checklist, /DevTools/i);
    assert.match(checklist, /Network/i);
    assert.match(checklist, /\/api\/his\/v1\//);
    assert.match(checklist, /Đã kết nối HIS/);
    assert.match(checklist, /navigator\.clipboard\.writeText/);
    assert.match(checklist, /execCommand/);

    const gitignore = fs.readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8");
    assert.match(gitignore, /^extension\/dist\/$/m);
    assert.match(gitignore, /^extension\/node_modules\/$/m);

    const pkg = JSON.parse(fs.readFileSync(path.join(EXTENSION_ROOT, "package.json"), "utf8"));
    assert.equal(pkg.dependencies, undefined);
    assert.ok(pkg.devDependencies?.esbuild);

    assert.deepEqual(resolveHisOriginContext(HIS_VDUH_ORIGIN), {
      id: "vduh",
      webOrigin: HIS_VDUH_ORIGIN,
      apiOrigin: HIS_VDUH_API_ORIGIN,
    });
    assert.deepEqual(resolveHisOriginContext(HIS_VDUH_API_ORIGIN), {
      id: "vduh",
      webOrigin: HIS_VDUH_ORIGIN,
      apiOrigin: HIS_VDUH_API_ORIGIN,
    });
    assert.equal(resolveHisOriginContext("https://his.vdug.org"), null);

    const parsedVduh = parseHisRoute(
      `${HIS_VDUH_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
    );
    assert.equal(parsedVduh.webOrigin, HIS_VDUH_ORIGIN);
    assert.equal(parsedVduh.apiOrigin, HIS_VDUH_API_ORIGIN);
    assert.equal(parsedVduh.patientId, "587722");

    const parsedVdug = parseHisRoute(
      "https://his.vdug.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722"
    );
    assert.equal(parsedVdug.webOrigin, null);
    assert.equal(parsedVdug.apiOrigin, null);
    assert.equal(parsedVdug.routeType, null);
  });
});
