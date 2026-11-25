/**
 * Global `chrome.*` API stub for running unit/integration tests in Node.js (`node --test`).
 */

function createMemoryStorageArea() {
  const store = new Map();

  return {
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(store.entries());
      }
      const keyList = Array.isArray(keys)
        ? keys
        : typeof keys === "string"
          ? [keys]
          : Object.keys(keys);
      const result = {};
      for (const key of keyList) {
        if (store.has(key)) {
          result[key] = store.get(key);
        } else if (keys && typeof keys === "object" && !Array.isArray(keys) && key in keys) {
          result[key] = keys[key];
        }
      }
      return result;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items ?? {})) {
        store.set(key, value);
      }
    },
    async remove(keys) {
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const key of keyList) {
        store.delete(key);
      }
    },
    async clear() {
      store.clear();
    },
  };
}

function createEventStub() {
  const listeners = new Set();
  return {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    hasListener(fn) {
      return listeners.has(fn);
    },
    _listeners: listeners,
  };
}

if (!globalThis.chrome) {
  globalThis.chrome = {
    storage: {
      session: createMemoryStorageArea(),
      local: createMemoryStorageArea(),
    },
    runtime: {
      id: "test-extension-id",
      onMessage: createEventStub(),
      async sendMessage() {
        return undefined;
      },
    },
    webRequest: {
      onSendHeaders: createEventStub(),
    },
  };
}
