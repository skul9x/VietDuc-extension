import test from "node:test";
import assert from "node:assert/strict";

import {
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  PHIEU_IN_QUERY,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  captureBearerFromHeaders,
  createMessageHandler,
  fetchLatestSurgery,
} from "../src/background/his-api-service.js";
import "../src/background/service-worker.js";

function createTrackedSessionStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  let setCalls = 0;
  let removeCalls = 0;

  return {
    get setCalls() {
      return setCalls;
    },
    get removeCalls() {
      return removeCalls;
    },
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(data.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (data.has(k)) {
          out[k] = data.get(k);
        }
      }
      return out;
    },
    async set(items) {
      setCalls += 1;
      for (const [k, v] of Object.entries(items)) {
        data.set(k, v);
      }
    },
    async remove(keys) {
      removeCalls += 1;
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        data.delete(k);
      }
    },
  };
}

test("service-worker.js registers webRequest and runtime.onMessage listeners at top level", () => {
  assert.equal(globalThis.chrome.webRequest.onSendHeaders._listeners.size >= 1, true);
  assert.equal(globalThis.chrome.runtime.onMessage._listeners.size >= 1, true);
});

test("captureBearerFromHeaders extracts Bearer token case-insensitively and skips duplicate/non-Bearer headers", async () => {
  const storage = createTrackedSessionStorage();

  // Ignores non-Bearer header
  const ignored = await captureBearerFromHeaders(
    [{ name: "Authorization", value: "Basic abc123" }],
    storage
  );
  assert.equal(ignored, false);
  assert.equal(storage.setCalls, 0);

  // Extracts lowercase authorization header
  const captured = await captureBearerFromHeaders(
    [
      { name: "Accept", value: "application/json" },
      { name: "authorization", value: "Bearer tok-123" },
    ],
    storage
  );
  assert.equal(captured, true);
  assert.equal(storage.setCalls, 1);
  const stored = await storage.get([STORAGE_KEYS.BEARER_TOKEN, STORAGE_KEYS.TOKEN_CAPTURED_AT]);
  assert.equal(stored[STORAGE_KEYS.BEARER_TOKEN], "tok-123");
  assert.equal(typeof stored[STORAGE_KEYS.TOKEN_CAPTURED_AT], "number");

  // Skips redundant write when token is identical
  const duplicate = await captureBearerFromHeaders(
    [{ name: "Authorization", value: "Bearer tok-123" }],
    storage
  );
  assert.equal(duplicate, false);
  assert.equal(storage.setCalls, 1);

  // Updates when token changes
  const updated = await captureBearerFromHeaders(
    [{ name: "Authorization", value: "Bearer tok-456" }],
    storage
  );
  assert.equal(updated, true);
  assert.equal(storage.setCalls, 2);
});

test("fetchLatestSurgery returns NO_TOKEN when storage.session has no bearerToken", async () => {
  const storage = createTrackedSessionStorage();
  const result = await fetchLatestSurgery("12345", {
    storage,
    fetchImpl: async () => {
      throw new Error("fetch should not be called without token");
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "NO_TOKEN");
});

test("fetchLatestSurgery executes two-step phieu-in -> XML pipeline and encodes path segments safely", async () => {
  const storage = createTrackedSessionStorage({ [STORAGE_KEYS.BEARER_TOKEN]: "jwt-valid" });
  const requestedUrls = [];

  const fetchImpl = async (url, options) => {
    requestedUrls.push({ url, auth: options.headers.Authorization });
    if (url === `${HIS_API_ORIGIN}/api/his/v1/nb-dot-dieu-tri/phieu-in/998877?${PHIEU_IN_QUERY}`) {
      return new Response(
        JSON.stringify({
          data: [
            {
              maBaoCao: "phieu_phau_thuat",
              maPhieu: "P114",
              dsSoPhieu: [
                {
                  soPhieu: "PT-001",
                  thoiGianThucHien: "2026-11-25T10:00:00Z",
                  dsDuongDan: ["/2026/11/phieu phau thuat.xml"],
                },
              ],
            },
          ],
        }),
        { status: 200 }
      );
    }

    if (url === `${HIS_API_ORIGIN}/api/his/v1/files/2026/11/phieu%20phau%20thuat.xml`) {
      const xml = `<root><duLieuKy><![CDATA[{"chanDoan":"Viêm ruột thừa cấp","tenDichVu":"[PT01] Cắt ruột thừa nội soi"}]]></duLieuKy></root>`;
      return new Response(xml, { status: 200 });
    }

    return new Response("Not Found", { status: 404 });
  };

  const result = await fetchLatestSurgery("998877", { storage, fetchImpl });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, {
    chanDoan: "Viêm ruột thừa cấp",
    tenDichVu: "Cắt ruột thừa nội soi",
    tenDichVuRaw: "[PT01] Cắt ruột thừa nội soi",
    thoiGianThucHien: "2026-11-25T10:00:00Z",
    soPhieu: "PT-001",
    source: "xml",
  });
  assert.equal(requestedUrls.length, 2);
  assert.equal(requestedUrls[0].auth, "Bearer jwt-valid");
});

test("fetchLatestSurgery clears session token on 401/403 and returns UNAUTHORIZED", async () => {
  const storage = createTrackedSessionStorage({
    [STORAGE_KEYS.BEARER_TOKEN]: "expired-token",
    [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 1700000000000,
  });

  const result = await fetchLatestSurgery("1001", {
    storage,
    fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "UNAUTHORIZED");
  assert.equal(storage.removeCalls, 1);
  const remaining = await storage.get([STORAGE_KEYS.BEARER_TOKEN, STORAGE_KEYS.TOKEN_CAPTURED_AT]);
  assert.deepEqual(remaining, {});
});

test("fetchLatestSurgery handles NO_SURGERY_REPORT and phieu_in_fallback", async () => {
  const storage = createTrackedSessionStorage({ [STORAGE_KEYS.BEARER_TOKEN]: "jwt-valid" });

  // Case 1: Empty dsSoPhieu -> NO_SURGERY_REPORT
  const emptyRes = await fetchLatestSurgery("1002", {
    storage,
    fetchImpl: async () =>
      new Response(JSON.stringify({ data: [{ maBaoCao: "phieu_khac", dsSoPhieu: [] }] }), {
        status: 200,
      }),
  });
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.code, "NO_SURGERY_REPORT");

  // Case 2: Missing xmlPath -> phieu_in_fallback using ten2
  const fallbackRes = await fetchLatestSurgery("1002", {
    storage,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              maPhieu: "P114",
              dsSoPhieu: [
                {
                  soPhieu: "PT-002",
                  thoiGianThucHien: "2026-11-25T11:00:00Z",
                  ten2: "[VD2.T] Phẫu thuật cố định cột sống (TLIF)",
                },
              ],
            },
          ],
        }),
        { status: 200 }
      ),
  });
  assert.equal(fallbackRes.ok, true);
  assert.deepEqual(fallbackRes.data, {
    chanDoan: null,
    tenDichVu: "Phẫu thuật cố định cột sống (TLIF)",
    tenDichVuRaw: "[VD2.T] Phẫu thuật cố định cột sống (TLIF)",
    thoiGianThucHien: "2026-11-25T11:00:00Z",
    soPhieu: "PT-002",
    source: "phieu_in_fallback",
  });
});

test("fetchLatestSurgery aborts and returns TIMEOUT when request exceeds timeoutMs", async () => {
  const storage = createTrackedSessionStorage({ [STORAGE_KEYS.BEARER_TOKEN]: "jwt-valid" });

  const result = await fetchLatestSurgery("1003", {
    storage,
    timeoutMs: 15,
    fetchImpl: (_url, { signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      }),
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "TIMEOUT");
});

test("createMessageHandler returns true for async actions, validates sender, and delivers sendResponse", async () => {
  const storage = createTrackedSessionStorage({
    [STORAGE_KEYS.BEARER_TOKEN]: "jwt-msg",
    [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 123456789,
  });

  const handler = createMessageHandler({
    storage,
    runtimeId: "ext-1",
    fetchImpl: async (url) => {
      if (url.includes("/phieu-in/")) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      return new Response("", { status: 404 });
    },
  });

  // 1. Unauthorized sender is rejected synchronously
  const forbiddenResponses = [];
  const keepOpenForbidden = handler(
    { type: "GET_AUTH_STATUS" },
    { origin: "https://evil.example.com" },
    (res) => forbiddenResponses.push(res)
  );
  assert.equal(keepOpenForbidden, false);
  assert.equal(forbiddenResponses[0].code, "FORBIDDEN");

  // 2. GET_AUTH_STATUS from extension origin returns true and resolves async
  const authStatus = await new Promise((resolve) => {
    const keepOpen = handler(
      { type: "GET_AUTH_STATUS" },
      { id: "ext-1" },
      (res) => resolve(res)
    );
    assert.equal(keepOpen, true);
  });
  assert.deepEqual(authStatus, {
    ok: true,
    hasToken: true,
    apiOrigin: HIS_API_ORIGIN,
    webOrigin: HIS_WEB_ORIGIN,
    tokenCapturedAt: 123456789,
    signer: null,
    origins: [
      {
        id: "lan",
        webOrigin: HIS_WEB_ORIGIN,
        apiOrigin: HIS_API_ORIGIN,
        hasToken: true,
        tokenCapturedAt: 123456789,
        signer: null,
      },
      {
        id: "vduh",
        webOrigin: HIS_VDUH_ORIGIN,
        apiOrigin: HIS_VDUH_API_ORIGIN,
        hasToken: false,
        tokenCapturedAt: null,
        signer: null,
      },
    ],
  });

  // 3. GET_LATEST_SURGERY from HIS_WEB_ORIGIN returns true and resolves async
  const surgeryResp = await new Promise((resolve) => {
    const keepOpen = handler(
      { type: "GET_LATEST_SURGERY", nbDotDieuTriId: "555" },
      { origin: HIS_WEB_ORIGIN },
      (res) => resolve(res)
    );
    assert.equal(keepOpen, true);
  });
  assert.equal(surgeryResp.ok, false);
  assert.equal(surgeryResp.code, "NO_SURGERY_REPORT");
});
