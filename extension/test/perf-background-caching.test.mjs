import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  PHIEU_IN_QUERY,
  STAFF_DIRECTORY_QUERY,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import {
  createBearerTokenCapturer,
  createMessageHandler,
  fetchLatestSurgery,
} from "../src/background/his-api-service.js";

function createEventStub() {
  const listeners = new Set();
  return {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    dispatch(...args) {
      for (const fn of listeners) {
        fn(...args);
      }
    },
  };
}

function createCountingStorage(initial = {}, { onChanged, areaName = "session" } = {}) {
  const data = new Map(Object.entries(initial));
  const counts = { get: 0, set: 0, remove: 0 };
  return {
    counts,
    async get(keys) {
      counts.get += 1;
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
      counts.set += 1;
      const changes = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: data.get(k), newValue: v };
        data.set(k, v);
      }
      onChanged?.dispatch(changes, areaName);
    },
    async remove(keys) {
      counts.remove += 1;
      const list = Array.isArray(keys) ? keys : [keys];
      const changes = {};
      for (const k of list) {
        if (data.has(k)) {
          changes[k] = { oldValue: data.get(k), newValue: undefined };
          data.delete(k);
        }
      }
      onChanged?.dispatch(changes, areaName);
    },
  };
}

function sendToHandler(handler, message) {
  return new Promise((resolve) => {
    const keepOpen = handler(message, { origin: HIS_WEB_ORIGIN }, resolve);
    assert.equal(keepOpen, true);
  });
}

describe("Perf: background caching & request de-duplication", () => {
  it("createBearerTokenCapturer skips storage for an unchanged token and re-captures after eviction", async () => {
    const onChanged = createEventStub();
    const storage = createCountingStorage({}, { onChanged });
    const capture = createBearerTokenCapturer({ storage, storageOnChanged: onChanged });
    const headers = [{ name: "Authorization", value: "Bearer tok-A" }];

    assert.equal(await capture(headers), true);
    const afterFirst = { ...storage.counts };
    assert.equal(afterFirst.set, 1);

    // 50 more HIS API requests with the same token: zero storage traffic.
    for (let i = 0; i < 50; i += 1) {
      assert.equal(await capture(headers), false);
    }
    assert.deepEqual(storage.counts, afterFirst);

    // Non-Bearer / missing headers are ignored without storage access.
    assert.equal(await capture([{ name: "Authorization", value: "Basic xyz" }]), false);
    assert.equal(await capture(undefined), false);
    assert.deepEqual(storage.counts, afterFirst);

    // Token evicted elsewhere (e.g. 401 handling) -> next request captures it again.
    await storage.remove([STORAGE_KEYS.BEARER_TOKEN, STORAGE_KEYS.TOKEN_CAPTURED_AT]);
    assert.equal(await capture(headers), true);
    assert.equal((await storage.get(STORAGE_KEYS.BEARER_TOKEN))[STORAGE_KEYS.BEARER_TOKEN], "tok-A");

    // A new token is written once.
    const setsBefore = storage.counts.set;
    assert.equal(await capture([{ name: "authorization", value: "Bearer tok-B" }]), true);
    assert.equal(storage.counts.set, setsBefore + 1);

    // Changes to other storage areas or keys do not reset the in-memory token.
    onChanged.dispatch({ [STORAGE_KEYS.BEARER_TOKEN]: { newValue: undefined } }, "local");
    onChanged.dispatch({ other: { newValue: 1 } }, "session");
    const getsBefore = storage.counts.get;
    assert.equal(await capture([{ name: "Authorization", value: "Bearer tok-B" }]), false);
    assert.equal(storage.counts.get, getsBefore);
  });

  it("caches GET_STAFF_DIRECTORY across popup opens and Service Worker restarts, honoring forceRefresh and NO_TOKEN", async () => {
    const storage = createCountingStorage({ [STORAGE_KEYS.BEARER_TOKEN]: "valid-jwt" });
    let nowMs = 1_000_000;
    let fetchCount = 0;
    const staffUrl = `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien/tong-hop?${STAFF_DIRECTORY_QUERY}`;
    const fetchImpl = async (url) => {
      assert.equal(url, staffUrl);
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          code: 0,
          data: [{ id: 4584, ma: "VD01207", ten: "Vũ Văn Cường", tenChucVu: "Phó trưởng khoa" }],
        }),
        { status: 200 }
      );
    };

    const handler = createMessageHandler({
      storage,
      fetchImpl,
      runtimeId: "ext-perf",
      cacheNow: () => nowMs,
    });

    const first = await sendToHandler(handler, { type: MESSAGE_TYPES.GET_STAFF_DIRECTORY });
    assert.equal(first.ok, true);
    assert.equal(first.data[0].label, "VD01207 - Vũ Văn Cường");
    assert.equal(fetchCount, 1);

    // Re-opening the popup hits the cache.
    const second = await sendToHandler(handler, { type: MESSAGE_TYPES.GET_STAFF_DIRECTORY });
    assert.equal(second.ok, true);
    assert.deepEqual(second.data, first.data);
    assert.equal(fetchCount, 1);

    // Concurrent requests share one network fetch.
    const [c1, c2] = await Promise.all([
      sendToHandler(handler, { type: MESSAGE_TYPES.GET_STAFF_DIRECTORY, forceRefresh: true }),
      sendToHandler(handler, { type: MESSAGE_TYPES.GET_STAFF_DIRECTORY, forceRefresh: true }),
    ]);
    assert.equal(c1.ok && c2.ok, true);
    assert.equal(fetchCount, 2);

    // Simulated Service Worker restart: a fresh handler reads the persisted session cache.
    const restartedHandler = createMessageHandler({
      storage,
      fetchImpl,
      runtimeId: "ext-perf",
      cacheNow: () => nowMs,
    });
    const afterRestart = await sendToHandler(restartedHandler, {
      type: MESSAGE_TYPES.GET_STAFF_DIRECTORY,
    });
    assert.equal(afterRestart.ok, true);
    assert.equal(fetchCount, 2);

    // Expired cache (TTL 30 min) refetches.
    nowMs += 31 * 60 * 1000;
    await sendToHandler(restartedHandler, { type: MESSAGE_TYPES.GET_STAFF_DIRECTORY });
    assert.equal(fetchCount, 3);

    // Without a session token, NO_TOKEN is still reported even though a cache exists.
    await storage.remove([STORAGE_KEYS.BEARER_TOKEN]);
    const noToken = await sendToHandler(restartedHandler, {
      type: MESSAGE_TYPES.GET_STAFF_DIRECTORY,
    });
    assert.equal(noToken.ok, false);
    assert.equal(noToken.code, "NO_TOKEN");
    assert.equal(fetchCount, 3);
  });

  it("does not cache failed staff directory responses", async () => {
    const storage = createCountingStorage({ [STORAGE_KEYS.BEARER_TOKEN]: "valid-jwt" });
    let fetchCount = 0;
    const handler = createMessageHandler({
      storage,
      runtimeId: "ext-perf",
      fetchImpl: async () => {
        fetchCount += 1;
        return new Response("Server Error", { status: 500 });
      },
    });
    const r1 = await sendToHandler(handler, { type: MESSAGE_TYPES.GET_STAFF_DIRECTORY });
    const r2 = await sendToHandler(handler, { type: MESSAGE_TYPES.GET_STAFF_DIRECTORY });
    assert.equal(r1.ok, false);
    assert.equal(r2.ok, false);
    assert.equal(fetchCount, 2);
    assert.equal(
      (await storage.get(STORAGE_KEYS.STAFF_DIRECTORY_CACHE))[STORAGE_KEYS.STAFF_DIRECTORY_CACHE],
      undefined
    );
  });

  it("fetchLatestSurgery reuses a pre-fetched phieu-in payload instead of requesting it again", async () => {
    const storage = createCountingStorage({ [STORAGE_KEYS.BEARER_TOKEN]: "valid-jwt" });
    const requestedUrls = [];
    const phieuInJson = {
      code: 0,
      data: [
        {
          maBaoCao: "phieu_phau_thuat",
          maPhieu: "P114",
          dsSoPhieu: [
            {
              soPhieu: "PT-1",
              thoiGianThucHien: "2026-11-26T08:00:00",
              dsDuongDan: ["ky/2026-11-26/p114.xml"],
            },
          ],
        },
      ],
    };

    const result = await fetchLatestSurgery("582732", {
      storage,
      phieuInJson,
      fetchImpl: async (url) => {
        requestedUrls.push(url);
        return new Response(
          `<root><duLieuKy><![CDATA[{"chanDoan":"Thoát vị đĩa đệm C5-C6","tenDichVu":"[VD2.T] Giải ép cổ trước"}]]></duLieuKy></root>`,
          { status: 200 }
        );
      },
    });

    assert.equal(result.ok, true);
    assert.equal(result.data.chanDoan, "Thoát vị đĩa đệm C5-C6");
    assert.equal(result.data.tenDichVu, "Giải ép cổ trước");
    assert.deepEqual(requestedUrls, [`${HIS_API_ORIGIN}/api/his/v1/files/ky/2026-11-26/p114.xml`]);
    assert.equal(
      requestedUrls.some((url) => url.includes(`/phieu-in/582732?${PHIEU_IN_QUERY}`)),
      false
    );
  });
});
