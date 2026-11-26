/**
 * Global `chrome.*` API stub for running unit/integration tests in Node.js (`node --test`).
 */

function createMemoryStorageArea(areaName, onChangedEvent) {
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
      const changes = {};
      for (const [key, value] of Object.entries(items ?? {})) {
        const oldValue = store.has(key) ? store.get(key) : undefined;
        store.set(key, value);
        changes[key] = { oldValue, newValue: value };
      }
      if (onChangedEvent && Object.keys(changes).length > 0) {
        onChangedEvent.dispatch(changes, areaName);
      }
    },
    async remove(keys) {
      const keyList = Array.isArray(keys) ? keys : [keys];
      const changes = {};
      for (const key of keyList) {
        if (store.has(key)) {
          changes[key] = { oldValue: store.get(key), newValue: undefined };
          store.delete(key);
        }
      }
      if (onChangedEvent && Object.keys(changes).length > 0) {
        onChangedEvent.dispatch(changes, areaName);
      }
    },
    async clear() {
      const changes = {};
      for (const [key, oldValue] of store.entries()) {
        changes[key] = { oldValue, newValue: undefined };
      }
      store.clear();
      if (onChangedEvent && Object.keys(changes).length > 0) {
        onChangedEvent.dispatch(changes, areaName);
      }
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
    dispatch(...args) {
      for (const fn of listeners) {
        fn(...args);
      }
    },
    _listeners: listeners,
  };
}

if (!globalThis.chrome) {
  const storageOnChanged = createEventStub();
  globalThis.chrome = {
    storage: {
      session: createMemoryStorageArea("session", storageOnChanged),
      local: createMemoryStorageArea("local", storageOnChanged),
      onChanged: storageOnChanged,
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
