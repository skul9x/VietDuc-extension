import { DEFAULT_DISCHARGE_SETTINGS, STORAGE_KEYS } from "./constants.js";
import { normalizeTemplateCase } from "./discharge-domain.js";

/**
 * Checks whether the extension runtime context is still valid (not orphaned after reload/update).
 *
 * @param {typeof chrome.runtime} [runtime]
 * @returns {boolean}
 */
export function isExtensionContextValid(runtime = globalThis.chrome?.runtime) {
  try {
    return Boolean(runtime && typeof runtime.id === "string" && runtime.id.length > 0);
  } catch {
    return false;
  }
}

/**
 * Validates and sanitizes raw discharge settings objects from storage or user input.
 * Missing, unexpected, or corrupted values fall back cleanly to defaults.
 *
 * @param {unknown} rawSettings
 * @returns {{ templateCase: "lung" | "co", doctorCode: string, doctorName: string }}
 */
export function sanitizeDischargeSettings(rawSettings) {
  if (!rawSettings || typeof rawSettings !== "object" || Array.isArray(rawSettings)) {
    return { ...DEFAULT_DISCHARGE_SETTINGS };
  }

  const templateCase = normalizeTemplateCase(rawSettings.templateCase);
  const rawCode = typeof rawSettings.doctorCode === "string" ? rawSettings.doctorCode.trim() : "";

  if (!rawCode) {
    return {
      templateCase,
      doctorCode: DEFAULT_DISCHARGE_SETTINGS.doctorCode,
      doctorName: DEFAULT_DISCHARGE_SETTINGS.doctorName,
    };
  }

  const rawName = typeof rawSettings.doctorName === "string" ? rawSettings.doctorName.trim() : "";
  const doctorName =
    rawName ||
    (rawCode === DEFAULT_DISCHARGE_SETTINGS.doctorCode ? DEFAULT_DISCHARGE_SETTINGS.doctorName : "");

  return {
    templateCase,
    doctorCode: rawCode,
    doctorName,
  };
}

/**
 * Loads discharge settings from `chrome.storage.local`, returning sanitized defaults
 * if storage is empty, corrupted, or the extension context has been invalidated.
 *
 * @param {{ storage?: chrome.storage.StorageArea, runtime?: typeof chrome.runtime }} [deps]
 * @returns {Promise<{ templateCase: "lung" | "co", doctorCode: string, doctorName: string }>}
 */
export async function loadDischargeSettings(deps = {}) {
  const {
    storage = globalThis.chrome?.storage?.local,
    runtime = globalThis.chrome?.runtime,
  } = deps;

  if (!isExtensionContextValid(runtime) || !storage || typeof storage.get !== "function") {
    return { ...DEFAULT_DISCHARGE_SETTINGS };
  }

  try {
    const stored = await storage.get(STORAGE_KEYS.DISCHARGE_SETTINGS);
    return sanitizeDischargeSettings(stored?.[STORAGE_KEYS.DISCHARGE_SETTINGS]);
  } catch {
    return { ...DEFAULT_DISCHARGE_SETTINGS };
  }
}

/**
 * Sanitizes and persists full or partial discharge settings to `chrome.storage.local`.
 *
 * @param {unknown} nextSettings
 * @param {{ storage?: chrome.storage.StorageArea, runtime?: typeof chrome.runtime }} [deps]
 * @returns {Promise<{ ok: boolean, code?: string, message?: string, settings: { templateCase: "lung" | "co", doctorCode: string, doctorName: string } }>}
 */
export async function saveDischargeSettings(nextSettings, deps = {}) {
  const {
    storage = globalThis.chrome?.storage?.local,
    runtime = globalThis.chrome?.runtime,
  } = deps;

  const sanitized = sanitizeDischargeSettings(nextSettings);

  if (!isExtensionContextValid(runtime) || !storage || typeof storage.set !== "function") {
    return {
      ok: false,
      code: "CONTEXT_INVALIDATED",
      message: "Extension vừa được cập nhật. Vui lòng F5 tải lại trang HIS.",
      settings: sanitized,
    };
  }

  try {
    await storage.set({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: sanitized,
    });
    return {
      ok: true,
      settings: sanitized,
    };
  } catch (error) {
    const message = error?.message || "Không thể lưu cài đặt.";
    const isInvalidated = /Extension context invalidated/i.test(message);
    return {
      ok: false,
      code: isInvalidated ? "CONTEXT_INVALIDATED" : "STORAGE_ERROR",
      message: isInvalidated
        ? "Extension vừa được cập nhật. Vui lòng F5 tải lại trang HIS."
        : message,
      settings: sanitized,
    };
  }
}

/**
 * Merges a partial settings patch with currently stored settings, validates, and saves.
 *
 * @param {Record<string, unknown>} partialSettings
 * @param {{ storage?: chrome.storage.StorageArea, runtime?: typeof chrome.runtime }} [deps]
 * @returns {Promise<{ ok: boolean, code?: string, message?: string, settings: { templateCase: "lung" | "co", doctorCode: string, doctorName: string } }>}
 */
export async function updateDischargeSettings(partialSettings, deps = {}) {
  const current = await loadDischargeSettings(deps);
  const patch =
    partialSettings && typeof partialSettings === "object" && !Array.isArray(partialSettings)
      ? partialSettings
      : {};

  // If doctorCode changes without an explicit doctorName in the patch, clear stale old doctorName
  // so sanitizeDischargeSettings resolves the default name for VD01207 or "" for another code.
  const merged = {
    ...current,
    ...patch,
  };
  if (
    typeof patch.doctorCode === "string" &&
    patch.doctorCode.trim() !== current.doctorCode &&
    !("doctorName" in patch)
  ) {
    delete merged.doctorName;
  }

  return saveDischargeSettings(merged, deps);
}

/**
 * Subscribes to `chrome.storage.onChanged` for `local` discharge settings changes.
 * Returns an unsubscribe function safe to call even after context invalidation.
 *
 * @param {(nextSettings: object, prevSettings: object) => void} onChange
 * @param {{ storageOnChanged?: chrome.storage.StorageChangedEvent, runtime?: typeof chrome.runtime }} [deps]
 * @returns {() => void}
 */
export function observeDischargeSettings(onChange, deps = {}) {
  const {
    storageOnChanged = globalThis.chrome?.storage?.onChanged,
    runtime = globalThis.chrome?.runtime,
  } = deps;

  if (
    typeof onChange !== "function" ||
    !isExtensionContextValid(runtime) ||
    !storageOnChanged ||
    typeof storageOnChanged.addListener !== "function"
  ) {
    return () => {};
  }

  const listener = (changes, areaName) => {
    if (areaName !== "local" || !changes || !(STORAGE_KEYS.DISCHARGE_SETTINGS in changes)) {
      return;
    }
    const change = changes[STORAGE_KEYS.DISCHARGE_SETTINGS];
    onChange(
      sanitizeDischargeSettings(change?.newValue),
      sanitizeDischargeSettings(change?.oldValue)
    );
  };

  try {
    storageOnChanged.addListener(listener);
  } catch {
    return () => {};
  }

  return () => {
    try {
      storageOnChanged.removeListener?.(listener);
    } catch {
      // Ignore cleanup errors when extension context is invalidated.
    }
  };
}
