import { DEFAULT_DISCHARGE_SETTINGS, STORAGE_KEYS } from "./constants.js";
import { normalizeDischargeMode, normalizeTemplateCase } from "./ui-helpers.js";

const SETTINGS_STAFF_PAIRS = Object.freeze([
  ["departmentHeadCode", "departmentHeadName"],
  ["hospitalDirectorCode", "hospitalDirectorName"],
  ["consultationChairCode", "consultationChairName"],
  ["consultationSurgeonCode", "consultationSurgeonName"],
  ["consultationSecretaryCode", "consultationSecretaryName"],
]);

function normalizeStringField(value) {
  return typeof value === "string" ? value.trim() : "";
}

function resolveStaffPair({
  rawCode,
  rawName,
  hasExplicitCode,
  legacyCode,
  legacyName,
  defaultCode,
  defaultName,
  allowLegacyMigration = false,
}) {
  if (hasExplicitCode) {
    const code = normalizeStringField(rawCode);
    if (!code) {
      return { code: defaultCode, name: defaultName };
    }
    const trimmedName = normalizeStringField(rawName);
    const name = trimmedName || (code === defaultCode ? defaultName : "");
    return { code, name };
  }

  if (allowLegacyMigration && legacyCode) {
    const name = legacyName || (legacyCode === defaultCode ? defaultName : "");
    return { code: legacyCode, name };
  }

  return { code: defaultCode, name: defaultName };
}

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
 * Validates and sanitizes raw clinician & workflow settings from storage or user input.
 * Migrates legacy single-signer `{ doctorCode, doctorName }` payloads into independent
 * `departmentHead*` and `hospitalDirector*` fields and falls back cleanly to defaults.
 *
 * @param {unknown} rawSettings
 * @returns {{
 *   templateCase: "lung" | "co",
 *   dischargeMode: "ra_vien" | "chuyen_tuyen",
 *   departmentHeadCode: string,
 *   departmentHeadName: string,
 *   hospitalDirectorCode: string,
 *   hospitalDirectorName: string,
 *   consultationChairCode: string,
 *   consultationChairName: string,
 *   consultationSurgeonCode: string,
 *   consultationSurgeonName: string,
 *   consultationSecretaryCode: string,
 *   consultationSecretaryName: string
 * }}
 */
export function sanitizeDischargeSettings(rawSettings) {
  if (!rawSettings || typeof rawSettings !== "object" || Array.isArray(rawSettings)) {
    return { ...DEFAULT_DISCHARGE_SETTINGS };
  }

  const templateCase = normalizeTemplateCase(rawSettings.templateCase);
  const dischargeMode = normalizeDischargeMode(rawSettings.dischargeMode);
  const legacyCode = normalizeStringField(rawSettings.doctorCode);
  const legacyName = normalizeStringField(rawSettings.doctorName);

  const departmentHead = resolveStaffPair({
    rawCode: rawSettings.departmentHeadCode,
    rawName: rawSettings.departmentHeadName,
    hasExplicitCode: typeof rawSettings.departmentHeadCode === "string",
    legacyCode,
    legacyName,
    defaultCode: DEFAULT_DISCHARGE_SETTINGS.departmentHeadCode,
    defaultName: DEFAULT_DISCHARGE_SETTINGS.departmentHeadName,
    allowLegacyMigration: true,
  });

  const hospitalDirector = resolveStaffPair({
    rawCode: rawSettings.hospitalDirectorCode,
    rawName: rawSettings.hospitalDirectorName,
    hasExplicitCode: typeof rawSettings.hospitalDirectorCode === "string",
    legacyCode,
    legacyName,
    defaultCode: DEFAULT_DISCHARGE_SETTINGS.hospitalDirectorCode,
    defaultName: DEFAULT_DISCHARGE_SETTINGS.hospitalDirectorName,
    allowLegacyMigration: true,
  });

  const consultationChair = resolveStaffPair({
    rawCode: rawSettings.consultationChairCode,
    rawName: rawSettings.consultationChairName,
    hasExplicitCode: typeof rawSettings.consultationChairCode === "string",
    defaultCode: DEFAULT_DISCHARGE_SETTINGS.consultationChairCode,
    defaultName: DEFAULT_DISCHARGE_SETTINGS.consultationChairName,
  });

  const consultationSurgeon = resolveStaffPair({
    rawCode: rawSettings.consultationSurgeonCode,
    rawName: rawSettings.consultationSurgeonName,
    hasExplicitCode: typeof rawSettings.consultationSurgeonCode === "string",
    defaultCode: DEFAULT_DISCHARGE_SETTINGS.consultationSurgeonCode,
    defaultName: DEFAULT_DISCHARGE_SETTINGS.consultationSurgeonName,
  });

  const consultationSecretary = resolveStaffPair({
    rawCode: rawSettings.consultationSecretaryCode,
    rawName: rawSettings.consultationSecretaryName,
    hasExplicitCode: typeof rawSettings.consultationSecretaryCode === "string",
    defaultCode: DEFAULT_DISCHARGE_SETTINGS.consultationSecretaryCode,
    defaultName: DEFAULT_DISCHARGE_SETTINGS.consultationSecretaryName,
  });

  return {
    templateCase,
    dischargeMode,
    departmentHeadCode: departmentHead.code,
    departmentHeadName: departmentHead.name,
    hospitalDirectorCode: hospitalDirector.code,
    hospitalDirectorName: hospitalDirector.name,
    consultationChairCode: consultationChair.code,
    consultationChairName: consultationChair.name,
    consultationSurgeonCode: consultationSurgeon.code,
    consultationSurgeonName: consultationSurgeon.name,
    consultationSecretaryCode: consultationSecretary.code,
    consultationSecretaryName: consultationSecretary.name,
  };
}

/**
 * Loads persisted Popup local preferences (`DISCHARGE_SETTINGS`, `FORM_LEGEND_OPEN`,
 * and `GUIDE_HINT_DISMISSED`) in a single batched `chrome.storage.local.get` IPC call.
 *
 * @param {{ storage?: chrome.storage.StorageArea, runtime?: typeof chrome.runtime }} [deps]
 * @returns {Promise<{ settings: ReturnType<typeof sanitizeDischargeSettings>, formLegendOpen: boolean, guideHintDismissed: boolean }>}
 */
export async function loadPopupLocalPreferences(deps = {}) {
  const {
    storage = globalThis.chrome?.storage?.local,
    runtime = globalThis.chrome?.runtime,
  } = deps;

  if (!isExtensionContextValid(runtime) || !storage || typeof storage.get !== "function") {
    return {
      settings: { ...DEFAULT_DISCHARGE_SETTINGS },
      formLegendOpen: false,
      guideHintDismissed: false,
    };
  }

  try {
    const stored = await storage.get([
      STORAGE_KEYS.DISCHARGE_SETTINGS,
      STORAGE_KEYS.FORM_LEGEND_OPEN,
      STORAGE_KEYS.GUIDE_HINT_DISMISSED,
    ]);
    return {
      settings: sanitizeDischargeSettings(stored?.[STORAGE_KEYS.DISCHARGE_SETTINGS]),
      formLegendOpen: Boolean(stored?.[STORAGE_KEYS.FORM_LEGEND_OPEN]),
      guideHintDismissed: Boolean(stored?.[STORAGE_KEYS.GUIDE_HINT_DISMISSED]),
    };
  } catch {
    return {
      settings: { ...DEFAULT_DISCHARGE_SETTINGS },
      formLegendOpen: false,
      guideHintDismissed: false,
    };
  }
}

/**
 * Loads discharge settings from `chrome.storage.local`, returning sanitized defaults
 * if storage is empty, corrupted, or the extension context has been invalidated.
 *
 * @param {{ storage?: chrome.storage.StorageArea, runtime?: typeof chrome.runtime }} [deps]
 * @returns {Promise<ReturnType<typeof sanitizeDischargeSettings>>}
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
 * @returns {Promise<{ ok: boolean, code?: string, message?: string, settings: ReturnType<typeof sanitizeDischargeSettings> }>}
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
 * @returns {Promise<{ ok: boolean, code?: string, message?: string, settings: ReturnType<typeof sanitizeDischargeSettings> }>}
 */
export async function updateDischargeSettings(partialSettings, deps = {}) {
  const current = await loadDischargeSettings(deps);
  const patch =
    partialSettings && typeof partialSettings === "object" && !Array.isArray(partialSettings)
      ? partialSettings
      : {};

  const merged = {
    ...current,
    ...patch,
  };

  // Support legacy partial updates containing doctorCode/doctorName when split keys are omitted.
  if ("doctorCode" in patch && !("departmentHeadCode" in patch)) {
    merged.departmentHeadCode = patch.doctorCode;
    if ("doctorName" in patch) {
      merged.departmentHeadName = patch.doctorName;
    } else if (normalizeStringField(patch.doctorCode) !== current.departmentHeadCode) {
      delete merged.departmentHeadName;
    }
  }
  if ("doctorCode" in patch && !("hospitalDirectorCode" in patch)) {
    merged.hospitalDirectorCode = patch.doctorCode;
    if ("doctorName" in patch) {
      merged.hospitalDirectorName = patch.doctorName;
    } else if (normalizeStringField(patch.doctorCode) !== current.hospitalDirectorCode) {
      delete merged.hospitalDirectorName;
    }
  }

  // If a staff code changes without an explicit name in the patch, clear the stale old name
  // so sanitizeDischargeSettings resolves the default name (if matching) or "" cleanly.
  for (const [codeKey, nameKey] of SETTINGS_STAFF_PAIRS) {
    if (
      typeof patch[codeKey] === "string" &&
      patch[codeKey].trim() !== current[codeKey] &&
      !(nameKey in patch)
    ) {
      delete merged[nameKey];
    }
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

/**
 * Loads the persisted open/closed state of the Tab-1 form legend from `chrome.storage.local`.
 * Defaults to `false` when unset, unavailable, or when the extension context is invalidated.
 *
 * @param {{ storage?: chrome.storage.StorageArea, runtime?: typeof chrome.runtime }} [deps]
 * @returns {Promise<boolean>}
 */
export async function loadFormLegendOpen(deps = {}) {
  const {
    storage = globalThis.chrome?.storage?.local,
    runtime = globalThis.chrome?.runtime,
  } = deps;

  if (!isExtensionContextValid(runtime) || !storage || typeof storage.get !== "function") {
    return false;
  }

  try {
    const stored = await storage.get(STORAGE_KEYS.FORM_LEGEND_OPEN);
    return Boolean(stored?.[STORAGE_KEYS.FORM_LEGEND_OPEN]);
  } catch {
    return false;
  }
}

/**
 * Persists the Tab-1 form legend open/closed state to `chrome.storage.local`
 * and returns the normalized boolean.
 *
 * @param {unknown} open
 * @param {{ storage?: chrome.storage.StorageArea, runtime?: typeof chrome.runtime }} [deps]
 * @returns {Promise<boolean>}
 */
export async function saveFormLegendOpen(open, deps = {}) {
  const {
    storage = globalThis.chrome?.storage?.local,
    runtime = globalThis.chrome?.runtime,
  } = deps;

  const normalized = Boolean(open);
  if (!isExtensionContextValid(runtime) || !storage || typeof storage.set !== "function") {
    return normalized;
  }

  try {
    await storage.set({
      [STORAGE_KEYS.FORM_LEGEND_OPEN]: normalized,
    });
  } catch {
    // Ignore storage write failures when extension context is invalidated.
  }

  return normalized;
}

/**
 * Subscribes to `chrome.storage.onChanged` for `local` changes to `STORAGE_KEYS.FORM_LEGEND_OPEN`.
 * Returns an unsubscribe function safe to call even after extension context invalidation.
 *
 * @param {(open: boolean) => void} onChange
 * @param {{ storageOnChanged?: chrome.storage.StorageChangedEvent, runtime?: typeof chrome.runtime }} [deps]
 * @returns {() => void}
 */
export function subscribeFormLegendOpen(onChange, deps = {}) {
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
    if (areaName !== "local" || !changes || !(STORAGE_KEYS.FORM_LEGEND_OPEN in changes)) {
      return;
    }
    const change = changes[STORAGE_KEYS.FORM_LEGEND_OPEN];
    onChange(Boolean(change?.newValue));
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

/**
 * Loads the persisted first-run guide onboarding dismissal flag from `chrome.storage.local`.
 * Defaults to `false` when unset, unavailable, or when the extension context is invalidated.
 *
 * @param {{ storage?: chrome.storage.StorageArea, runtime?: typeof chrome.runtime }} [deps]
 * @returns {Promise<boolean>}
 */
export async function loadGuideHintDismissed(deps = {}) {
  const {
    storage = globalThis.chrome?.storage?.local,
    runtime = globalThis.chrome?.runtime,
  } = deps;

  if (!isExtensionContextValid(runtime) || !storage || typeof storage.get !== "function") {
    return false;
  }

  try {
    const stored = await storage.get(STORAGE_KEYS.GUIDE_HINT_DISMISSED);
    return Boolean(stored?.[STORAGE_KEYS.GUIDE_HINT_DISMISSED]);
  } catch {
    return false;
  }
}

/**
 * Persists the first-run guide onboarding dismissal flag to `chrome.storage.local`
 * and returns the normalized boolean.
 *
 * @param {unknown} dismissed
 * @param {{ storage?: chrome.storage.StorageArea, runtime?: typeof chrome.runtime }} [deps]
 * @returns {Promise<boolean>}
 */
export async function saveGuideHintDismissed(dismissed, deps = {}) {
  const {
    storage = globalThis.chrome?.storage?.local,
    runtime = globalThis.chrome?.runtime,
  } = deps;

  const normalized = Boolean(dismissed);
  if (!isExtensionContextValid(runtime) || !storage || typeof storage.set !== "function") {
    return normalized;
  }

  try {
    await storage.set({
      [STORAGE_KEYS.GUIDE_HINT_DISMISSED]: normalized,
    });
  } catch {
    // Ignore storage write failures when extension context is invalidated.
  }

  return normalized;
}

/**
 * Subscribes to `chrome.storage.onChanged` for `local` changes to `STORAGE_KEYS.GUIDE_HINT_DISMISSED`.
 * Returns an unsubscribe function safe to call even after extension context invalidation.
 *
 * @param {(dismissed: boolean) => void} onChange
 * @param {{ storageOnChanged?: chrome.storage.StorageChangedEvent, runtime?: typeof chrome.runtime }} [deps]
 * @returns {() => void}
 */
export function subscribeGuideHintDismissed(onChange, deps = {}) {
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
    if (areaName !== "local" || !changes || !(STORAGE_KEYS.GUIDE_HINT_DISMISSED in changes)) {
      return;
    }
    const change = changes[STORAGE_KEYS.GUIDE_HINT_DISMISSED];
    onChange(Boolean(change?.newValue));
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
