import { copyTextToClipboard } from "../content/clipboard.js";
import {
  ADDRESS_COPY_BUTTON_LABEL,
  ADDRESS_COPY_FEEDBACK_LABEL,
  DEFAULT_DISCHARGE_SETTINGS,
  DISCHARGE_MODES,
  GUIDE_PAGE_PATH,
  GUIDE_SECTION_IDS,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_A_DRAFT_DEBOUNCE_MS,
  MUC_A_DRAFT_MAX_ENTRIES,
  MUC_A_MOUNT_SLOTS,
  MUC_A_PHASES,
  MUC_A_REASON_MAX_LENGTH,
  P205_L2_ITEM_STATUSES,
  PREOP_CARE_DEFAULT_DATE_OFFSET,
  PREOP_MEAL_DEFAULT_DATE_OFFSET,
  PREOP_STAGES,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../shared/constants.js";
import {
  isExtensionContextValid,
  loadPopupLocalPreferences,
  observeDischargeSettings,
  saveFormLegendOpen,
  saveGuideHintDismissed,
  subscribeFormLegendOpen,
  subscribeGuideHintDismissed,
  updateDischargeSettings,
} from "../shared/discharge-settings.js";
import {
  buildDirectorFormsSnapshot,
  buildGuidePageUrl,
  buildMucAEditorUrl,
  buildPatientAddressLookupPrompt,
  buildPatientDetailWebUrl,
  buildPreopDateOptions,
  computeConsultationExtractDisplay,
  computeCoverSheetDisplay,
  computeDirectorL2QueueDisplay,
  computeDirectorL2QueueRowDisplay,
  computeDirectorTwoFormsDisplay,
  computeFourFormsDisplay,
  computeMucADisplay,
  computeP205L2QueueDisplay,
  computePreopPanelDisplay,
  createDefaultPreopSessionState,
  extractReasonFromNgoaiKhoa,
  findLatestP205SignedRecord,
  formatDoctorDisplay,
  formatOriginHostLabel,
  formatPreopActionOutcome,
  getDirectorL2BatchStateStorageKey,
  getDirectorL2QueueStorageKey,
  getFourFormLegendEntries,
  getMucADraftFromMap,
  getP205L2BatchStateStorageKey,
  getP205L2QueueStorageKey,
  getP205SignedCacheStorageKey,
  normalizeAddressText,
  normalizeDateOffset,
  normalizeDiagnosis,
  normalizeDischargeMode,
  normalizeTemplateCase,
  normalizeWidgetTab,
  removeMucADraftFromMap,
  resolveMucAMountTarget,
  sanitizeDirectorL2BatchState,
  sanitizeDirectorL2Queue,
  sanitizeMucADraftMap,
  sanitizeP205L2BatchState,
  sanitizeP205L2Queue,
  sanitizeP205SignedCache,
  sanitizePreopSessionState,
  setupAriaTabs,
  upsertMucADraftMap,
} from "../shared/ui-helpers.js";
import {
  parseHisRoute,
  resolveHisOriginContext,
  resolveHisSharedWorkflowScope,
} from "../shared/url-parser.js";

const SAVE_DEBOUNCE_MS = 200;
const COPY_FEEDBACK_MS = 1500;
const DEFAULT_STAFF_SEARCH_DEBOUNCE_MS = 120;
export const DEFAULT_MAX_UNFILTERED_OPTIONS = 250;
const NON_AUTH_RPC_TYPES = new Set([
  MESSAGE_TYPES.GET_AUTH_STATUS,
  MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE,
  MESSAGE_TYPES.ADD_P205_L2_QUEUE_ITEM,
  MESSAGE_TYPES.REMOVE_P205_L2_QUEUE_ITEM,
  MESSAGE_TYPES.CLEAR_P205_L2_QUEUE,
  MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE,
  MESSAGE_TYPES.ADD_DIRECTOR_L2_QUEUE_ITEM,
  MESSAGE_TYPES.REMOVE_DIRECTOR_L2_QUEUE_ITEM,
  MESSAGE_TYPES.CLEAR_DIRECTOR_L2_QUEUE,
]);

/**
 * Compares two discharge settings objects across all keys in `DEFAULT_DISCHARGE_SETTINGS`.
 *
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
export function areSettingsEqual(a, b) {
  if (!a || !b || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  for (const key of Object.keys(DEFAULT_DISCHARGE_SETTINGS)) {
    if (a[key] !== b[key]) {
      return false;
    }
  }
  return true;
}

function createEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) {
    el.className = className;
  }
  if (text !== undefined) {
    el.textContent = text;
  }
  return el;
}

function clearElement(el) {
  if (!el) {
    return;
  }
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function renderFormLegendRows(listEl, doc) {
  if (!listEl || !doc) {
    return;
  }
  clearElement(listEl);
  for (const entry of getFourFormLegendEntries()) {
    const row = createEl(doc, "div", "form-legend-row");
    row.appendChild(createEl(doc, "code", "form-legend-code", entry.code));
    const labelEl = createEl(doc, "span", "form-legend-label", entry.label);
    if (entry.note) {
      labelEl.appendChild(createEl(doc, "span", "form-legend-note", ` (${entry.note})`));
    }
    row.appendChild(labelEl);
    listEl.appendChild(row);
  }
}

function setBinaryToggleState(primaryBtn, secondaryBtn, isPrimaryActive) {
  if (primaryBtn) {
    primaryBtn.setAttribute?.("aria-pressed", isPrimaryActive ? "true" : "false");
    primaryBtn.className = isPrimaryActive ? "toggle-btn toggle-btn-active" : "toggle-btn";
  }
  if (secondaryBtn) {
    secondaryBtn.setAttribute?.("aria-pressed", isPrimaryActive ? "false" : "true");
    secondaryBtn.className = isPrimaryActive ? "toggle-btn" : "toggle-btn toggle-btn-active";
  }
}

function setToggleGroupState(lungBtn, coBtn, selectedCase) {
  setBinaryToggleState(
    lungBtn,
    coBtn,
    normalizeTemplateCase(selectedCase) === TEMPLATE_CASES.LUNG
  );
}

function setModeToggleState(raVienBtn, chuyenTuyenBtn, selectedMode) {
  setBinaryToggleState(
    raVienBtn,
    chuyenTuyenBtn,
    normalizeDischargeMode(selectedMode) === DISCHARGE_MODES.RA_VIEN
  );
}

function appendReconnectGuidance(message, code) {
  let errMessage = message || "Đã xảy ra lỗi khi kết nối HIS.";
  if (
    (code === "NO_TOKEN" || code === "UNAUTHORIZED") &&
    !errMessage.includes("Vui lòng F5 tải lại trang HIS")
  ) {
    errMessage = `${errMessage} Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới.`;
  }
  return errMessage;
}

function formatRuntimeError(error, fallback) {
  return /Extension context invalidated/i.test(error?.message || "")
    ? "Extension vừa được cập nhật. Vui lòng F5 tải lại trang HIS."
    : error?.message || fallback;
}

function isAuthFailureCode(code) {
  return code === "NO_TOKEN" || code === "UNAUTHORIZED" || code === "INVALID_TOKEN";
}

function buildReferralFailureStatus(response, fallbackMessage) {
  const rawMessage = response?.message || fallbackMessage;
  const failedForm = response?.failedForm ? String(response.failedForm) : null;
  const completedForms = Array.isArray(response?.completedForms) ? response.completedForms : [];
  let message = appendReconnectGuidance(rawMessage, response?.code);
  if (failedForm && !message.includes(failedForm)) {
    message = `Lỗi tại ${failedForm}: ${message}`;
  }
  const details = [];
  if (completedForms.length > 0) {
    const summary = completedForms
      .map((item) => (item?.soPhieu ? `${item.formCode} (${item.soPhieu})` : item?.formCode))
      .filter(Boolean)
      .join(", ");
    if (summary && !message.includes(summary)) {
      details.push(`Đã gán ký trước khi dừng: ${summary}`);
    }
  }
  return { message, details };
}

async function sendMessageToTab(tabs, runtime, tabId, message) {
  if (!tabs || typeof tabs.sendMessage !== "function") {
    return {
      ok: false,
      code: "NO_TABS_MESSAGING",
      message: "Không thể gửi lệnh tới tab HIS.",
    };
  }

  try {
    const response = await Promise.resolve(tabs.sendMessage(tabId, message));
    if (runtime?.lastError) {
      return {
        ok: false,
        code: "TAB_CONNECTION_ERROR",
        message: "Không thể kết nối với trang HIS. Vui lòng F5 tải lại trang bệnh nhân rồi thử lại.",
      };
    }
    if (!response) {
      return {
        ok: false,
        code: "EMPTY_TAB_RESPONSE",
        message: "Trang HIS chưa sẵn sàng nhận lệnh. Vui lòng F5 tải lại trang bệnh nhân.",
      };
    }
    return response;
  } catch {
    return {
      ok: false,
      code: "TAB_CONNECTION_ERROR",
      message: "Không thể kết nối với trang HIS. Vui lòng F5 tải lại trang bệnh nhân rồi thử lại.",
    };
  }
}

/**
 * Normalizes Vietnamese text for accent-insensitive, case-insensitive substring matching.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeVietnameseSearch(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .trim();
}

/**
 * Pre-computes accent-insensitive `_searchText` once per staff item for O(N) filtering without re-normalizing.
 *
 * @param {Array<object>} rawCatalog
 * @returns {Array<object>}
 */
export function prepareStaffCatalog(rawCatalog) {
  if (!Array.isArray(rawCatalog)) {
    return [];
  }
  return rawCatalog.map((item) => {
    if (!item || typeof item !== "object") {
      return item;
    }
    const _searchText = normalizeVietnameseSearch(
      `${item.ma ?? ""} ${item.ten ?? ""} ${item.label ?? ""} ${item.tenChucVu ?? ""}`
    );
    return { ...item, _searchText };
  });
}

/**
 * Filters staff directory options by code, name, or job title (case- and accent-insensitive).
 *
 * @param {Array<{ ma: string, ten: string, label: string, tenChucVu?: string | null, _searchText?: string }>} staffList
 * @param {string} query
 */
export function filterStaffOptions(staffList, query) {
  const list = Array.isArray(staffList) ? staffList : [];
  const q = normalizeVietnameseSearch(typeof query === "string" ? query : "");
  if (!q) {
    return list;
  }
  return list.filter((item) => {
    const haystack =
      typeof item?._searchText === "string"
        ? item._searchText
        : normalizeVietnameseSearch(
            `${item?.ma ?? ""} ${item?.ten ?? ""} ${item?.label ?? ""} ${item?.tenChucVu ?? ""}`
          );
    return haystack.includes(q);
  });
}

/**
 * Reusable parameterized controller for a HIS staff search + select + manual code/name picker.
 *
 * @param {{
 *   codeKey: string,
 *   nameKey: string,
 *   defaultCode?: string,
 *   defaultName?: string,
 *   emptyLabel?: string,
 *   searchDebounceMs?: number,
 *   currentEl?: Element | null,
 *   searchInput?: HTMLInputElement | null,
 *   selectEl?: HTMLSelectElement | null,
 *   codeInput?: HTMLInputElement | null,
 *   nameInput?: HTMLInputElement | null
 * }} config
 * @param {{
 *   doc: Document,
 *   getStaffCatalog: () => Array<object>,
 *   getStaffByCode?: (code: string) => object | null | undefined,
 *   onChange?: () => void,
 *   searchDebounceMs?: number,
 *   maxUnfilteredOptions?: number
 * }} deps
 */
export function createStaffPickerController(
  config,
  { doc, getStaffCatalog, getStaffByCode, onChange = () => {}, searchDebounceMs, maxUnfilteredOptions }
) {
  const {
    codeKey,
    nameKey,
    defaultCode = "",
    defaultName = "",
    emptyLabel = "",
    currentEl = null,
    searchInput = null,
    selectEl = null,
    codeInput = null,
    nameInput = null,
  } = config;

  const rawDebounce = searchDebounceMs ?? config.searchDebounceMs;
  const debounceMs = Number.isFinite(Number(rawDebounce))
    ? Math.max(0, Number(rawDebounce))
    : DEFAULT_STAFF_SEARCH_DEBOUNCE_MS;

  const rawMaxOptions = maxUnfilteredOptions ?? config.maxUnfilteredOptions;
  const maxOptions =
    Number.isFinite(Number(rawMaxOptions)) && Number(rawMaxOptions) > 0
      ? Math.floor(Number(rawMaxOptions))
      : DEFAULT_MAX_UNFILTERED_OPTIONS;

  let currentCode = defaultCode;
  let currentName = defaultName;
  let searchDebounceTimer = null;
  let lastRenderedCatalog = null;
  let lastRenderedQuery = null;
  let hasRenderedOptions = false;
  let renderedCodes = new Set();

  function clearSearchDebounce() {
    if (searchDebounceTimer !== null) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
  }

  function formatDisplay(code, name) {
    const trimmedCode = String(code ?? "").trim();
    if (!trimmedCode) {
      return emptyLabel || "Chưa chọn";
    }
    return formatDoctorDisplay(trimmedCode, String(name ?? "").trim());
  }

  function updateCurrentBanner() {
    if (currentEl) {
      currentEl.textContent = formatDisplay(currentCode, currentName);
    }
  }

  function commitFragment(fragment) {
    if (!fragment) {
      return;
    }
    if (typeof selectEl.replaceChildren === "function") {
      selectEl.replaceChildren(fragment);
    } else {
      clearElement(selectEl);
      selectEl.appendChild(fragment);
    }
  }

  function renderOptions({ force = false } = {}) {
    if (!selectEl) {
      return;
    }

    const catalog = getStaffCatalog();
    const query = searchInput?.value ?? "";
    const trimmedQuery = String(query).trim();

    if (
      !force &&
      hasRenderedOptions &&
      catalog === lastRenderedCatalog &&
      trimmedQuery === lastRenderedQuery &&
      (!currentCode || renderedCodes.has(currentCode))
    ) {
      selectEl.value = currentCode;
      return;
    }

    const filtered = filterStaffOptions(catalog, query);
    let optionsToRender = [...filtered];

    const fragment =
      typeof doc.createDocumentFragment === "function" ? doc.createDocumentFragment() : null;
    if (!fragment) {
      clearElement(selectEl);
    }
    const targetParent = fragment ?? selectEl;
    const nextRenderedCodes = new Set();

    if (emptyLabel) {
      const emptyChoice = createEl(doc, "option", null, emptyLabel);
      emptyChoice.value = "";
      if (!currentCode) {
        emptyChoice.selected = true;
      }
      targetParent.appendChild(emptyChoice);
    }

    if (
      !trimmedQuery &&
      currentCode &&
      !optionsToRender.some((item) => String(item?.ma ?? "").trim() === currentCode)
    ) {
      optionsToRender.unshift({
        ma: currentCode,
        ten: currentName,
        label: formatDoctorDisplay(currentCode, currentName),
      });
    }

    let truncatedTotal = 0;
    if (optionsToRender.length > maxOptions) {
      truncatedTotal = optionsToRender.length;
      if (currentCode) {
        const currentIdx = optionsToRender.findIndex(
          (item) => String(item?.ma ?? "").trim() === currentCode
        );
        if (currentIdx >= maxOptions) {
          optionsToRender = [
            optionsToRender[currentIdx],
            ...optionsToRender.slice(0, Math.max(0, maxOptions - 1)),
          ];
        } else {
          optionsToRender = optionsToRender.slice(0, maxOptions);
        }
      } else {
        optionsToRender = optionsToRender.slice(0, maxOptions);
      }
    }

    if (optionsToRender.length === 0 && !emptyLabel) {
      const emptyOpt = createEl(doc, "option", null, "Không tìm thấy nhân viên phù hợp");
      emptyOpt.value = "";
      emptyOpt.disabled = true;
      targetParent.appendChild(emptyOpt);
      commitFragment(fragment);
      lastRenderedCatalog = catalog;
      lastRenderedQuery = trimmedQuery;
      hasRenderedOptions = true;
      renderedCodes = nextRenderedCodes;
      return;
    }

    for (const staff of optionsToRender) {
      const staffCode = String(staff?.ma ?? "").trim();
      const staffName = String(staff?.ten ?? "").trim();
      const label = staff?.label || formatDoctorDisplay(staffCode, staffName);
      const opt = createEl(doc, "option", null, label);
      opt.value = staffCode;
      if (staffCode) {
        nextRenderedCodes.add(staffCode);
      }
      if (staffCode === currentCode) {
        opt.selected = true;
      }
      targetParent.appendChild(opt);
    }

    if (truncatedTotal > 0) {
      const hintOpt = createEl(
        doc,
        "option",
        null,
        `Hiển thị ${optionsToRender.length}/${truncatedTotal} nhân viên — nhập tên hoặc mã để lọc thêm`
      );
      hintOpt.value = "";
      hintOpt.disabled = true;
      targetParent.appendChild(hintOpt);
    }

    commitFragment(fragment);
    selectEl.value = currentCode;
    lastRenderedCatalog = catalog;
    lastRenderedQuery = trimmedQuery;
    hasRenderedOptions = true;
    renderedCodes = nextRenderedCodes;
  }

  function setValues(code, name, { notify = false, deferRender = false } = {}) {
    currentCode = String(code ?? "").trim();
    currentName = String(name ?? "").trim();
    if (codeInput) {
      codeInput.value = currentCode;
    }
    if (nameInput) {
      nameInput.value = currentName;
    }
    updateCurrentBanner();
    if (!deferRender) {
      renderOptions();
    }
    if (notify) {
      onChange();
    }
  }

  function syncFromSettings(settings, { deferRender = false } = {}) {
    const rawCode = settings?.[codeKey];
    const rawName = settings?.[nameKey];
    setValues(
      typeof rawCode === "string" ? rawCode : defaultCode,
      typeof rawName === "string" ? rawName : defaultName,
      { notify: false, deferRender }
    );
  }

  function getValues() {
    const code = codeInput ? String(codeInput.value ?? "").trim() : currentCode;
    const name = nameInput ? String(nameInput.value ?? "").trim() : currentName;
    return {
      [codeKey]: code,
      [nameKey]: name,
    };
  }

  searchInput?.addEventListener?.("input", () => {
    clearSearchDebounce();
    if (debounceMs <= 0) {
      renderOptions();
      return;
    }
    searchDebounceTimer = setTimeout(() => {
      searchDebounceTimer = null;
      renderOptions();
    }, debounceMs);
  });

  selectEl?.addEventListener?.("change", () => {
    const selectedCode = String(selectEl.value ?? "").trim();
    if (!selectedCode) {
      if (emptyLabel) {
        setValues("", "", { notify: true });
      }
      return;
    }
    const matched =
      typeof getStaffByCode === "function"
        ? getStaffByCode(selectedCode)
        : getStaffCatalog().find((item) => String(item?.ma ?? "").trim() === selectedCode);
    const nextName =
      matched?.ten ?? (selectedCode === currentCode ? currentName : "");
    setValues(selectedCode, nextName, { notify: true });
  });

  const handleManualInput = () => {
    currentCode = String(codeInput?.value ?? "").trim();
    currentName = String(nameInput?.value ?? "").trim();
    updateCurrentBanner();
    onChange();
  };

  codeInput?.addEventListener?.("input", handleManualInput);
  nameInput?.addEventListener?.("input", handleManualInput);

  return {
    syncFromSettings,
    renderOptions,
    setValues,
    getValues,
    cleanup: clearSearchDebounce,
    getCode: () => (codeInput ? String(codeInput.value ?? "").trim() : currentCode),
    getName: () => (nameInput ? String(nameInput.value ?? "").trim() : currentName),
  };
}

/**
 * Initializes the MV3 toolbar popup (2-Tab WAI-ARIA view, multi-origin active tab detection,
 * consultation autofill & P205 extract signing, and split Settings staff pickers).
 *
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   nav?: Navigator,
 *   runtime?: typeof chrome.runtime,
 *   tabs?: typeof chrome.tabs,
 *   storage?: chrome.storage.StorageArea,
 *   storageOnChanged?: chrome.storage.StorageChangedEvent,
 *   searchDebounceMs?: number,
 *   maxUnfilteredOptions?: number
 * }} [deps]
 */
export async function initPopupApp({
  doc = globalThis.document,
  win = globalThis.window,
  nav = globalThis.navigator,
  runtime = globalThis.chrome?.runtime,
  tabs = globalThis.chrome?.tabs,
  storage = globalThis.chrome?.storage?.local,
  storageOnChanged = globalThis.chrome?.storage?.onChanged,
  searchDebounceMs = DEFAULT_STAFF_SEARCH_DEBOUNCE_MS,
  maxUnfilteredOptions = DEFAULT_MAX_UNFILTERED_OPTIONS,
  nowDate = new Date(),
} = {}) {
  const $ = (id) => doc.getElementById(id);
  const originChipEl = $("origin-chip");
  const authErrorBannerEl = $("auth-error-banner");
  const authErrorTextEl = $("auth-error-text");

  const mainViewEl = $("main-view");
  const guideOpenBtn = $("guide-open-btn");
  const guideOnboardingBannerEl = $("guide-onboarding-banner");
  const guideOnboardingOpenBtn = $("guide-onboarding-open-btn");
  const guideOnboardingDismissBtn = $("guide-onboarding-dismiss-btn");
  const authErrorGuideBtn = $("auth-error-guide-btn");
  const formLegendGuideBtn = $("form-legend-guide-btn");
  const settingsToggleBtn = $("settings-toggle-btn");
  const settingsSection = $("settings-section");
  const settingsBackBtn = $("settings-back-btn");

  const tabListEl = doc.querySelector?.('[role="tablist"]') ?? null;
  const tabDischargeBtn = $("tab-discharge");
  const tabConsultationBtn = $("tab-consultation");
  const panelDischargeEl = $("panel-discharge");
  const panelConsultationEl = $("panel-consultation");

  const caseLungBtn = $("case-lung-btn");
  const caseCoBtn = $("case-co-btn");
  const modeRaVienBtn = $("mode-ravien-btn");
  const modeChuyenTuyenBtn = $("mode-chuyentuyen-btn");
  const autofillBtn = $("autofill-btn");
  const autofillStatusEl = $("autofill-status");

  const patientAddressValueEl = $("patient-address-value");
  const copyAddressBtn = $("copy-address-btn");
  const copyAddressLiveEl = $("copy-address-live");

  const coverSheetBadgeEl = $("cover-sheet-badge");
  const coverSheetP478BadgeEl = $("cover-sheet-p478-badge");
  const coverSheetMucBBadgeEl = $("cover-sheet-mucb-badge");
  const coverSheetSignerEl = $("cover-sheet-signer");
  const coverSheetSignBtn = $("cover-sheet-sign-btn");
  const coverSheetStatusEl = $("cover-sheet-status");

  const referralSectionEl = $("referral-section");
  const referralTitleEl = $("referral-title");
  const referralBadgeEl = $("referral-badge");
  const referralP036BadgeEl = $("referral-p036-badge");
  const referralP060BadgeEl = $("referral-p060-badge");
  const referralP1324BadgeEl = $("referral-p1324-badge");
  const referralP025BadgeEl = $("referral-p025-badge");
  const referralP054BadgeEl = $("referral-p054-badge");
  const referralInfoEl = $("referral-info");
  const dischargeSignBtn = $("discharge-sign-btn");
  const referralSignBtn = $("referral-sign-btn");
  const directorQueueSectionEl = $("director-queue-section");
  const directorQueueBadgeEl = $("director-queue-badge");
  const directorQueueClearBtn = $("director-queue-clear-btn");
  const directorQueueSignerEl = $("director-queue-signer");
  const directorSignGroupEl = $("director-sign-group");
  const directorSignInfoEl = $("director-sign-info");
  const directorQueueEnqueueBtn = $("director-queue-enqueue-btn");
  const directorSignBtn = $("director-sign-btn");
  const directorSignStatusEl = $("director-sign-status");
  const directorQueueProgressEl = $("director-queue-progress");
  const directorQueueProgressFillEl = $("director-queue-progress-fill");
  const directorQueueListEl = $("director-queue-list");
  const directorQueueBatchBtn = $("director-queue-batch-btn");
  const directorQueueBatchStatusEl = $("director-queue-batch-status");
  const referralStatusEl = $("referral-status");
  const formLegendEl = $("form-legend");
  const formLegendListEl = $("form-legend-list");

  const mucASlotDischargeEl = $("muc-a-slot-discharge");
  const mucASlotConsultationEl = $("muc-a-slot-consultation");
  const mucASectionEl = $("muc-a-section");
  const mucABadgeEl = $("muc-a-badge");
  const mucACheckBtn = $("muc-a-check-btn");
  const mucAInfoEl = $("muc-a-info");
  const mucAFormBodyEl = $("muc-a-form-body");
  const mucADraftStatusEl = $("muc-a-draft-status");
  const mucAClearBtn = $("muc-a-clear-btn");
  const mucANgoaiKhoaInput = $("muc-a-ngoai-khoa-input");
  const mucAReasonGroupEl = $("muc-a-reason-group");
  const mucAReasonModeEl = $("muc-a-reason-mode");
  const mucAReasonResetBtn = $("muc-a-reason-reset-btn");
  const mucAReasonCounterEl = $("muc-a-reason-counter");
  const mucAReasonInput = $("muc-a-reason-input");
  const mucARunBtn = $("muc-a-run-btn");
  const mucAOpenBtn = $("muc-a-open-btn");
  const mucAActionStatusEl = $("muc-a-action-status");

  const preopPrepSectionEl = $("preop-prep-section");
  const preopStageBadgeEl = $("preop-stage-badge");
  const preopCareDateSelectEl = $("preop-care-date-select");
  const preopCaseLungBtn = $("preop-case-lung-btn");
  const preopCaseCoBtn = $("preop-case-co-btn");
  const preopCareBtn = $("preop-care-btn");
  const preopEnemaBtn = $("preop-enema-btn");
  const preopMedicineBtn = $("preop-medicine-btn");
  const preopCementBtn = $("preop-cement-btn");
  const preopMealDateSelectEl = $("preop-meal-date-select");
  const preopMealBtn = $("preop-meal-btn");
  const preopStatusEl = $("preop-status");

  const consultAutofillBtn = $("consult-autofill-btn");
  const consultAutofillStatusEl = $("consult-autofill-status");
  const consultExtractBadgeEl = $("consult-extract-badge");
  const consultExtractCheckBtn = $("consult-extract-check-btn");
  const consultExtractEnqueueBtn = $("consult-extract-enqueue-btn");
  const consultExtractInfoEl = $("consult-extract-info");
  const consultExtractSignBtn = $("consult-extract-sign-btn");
  const consultExtractStatusEl = $("consult-extract-status");
  const p205L2QueuePanelEl = $("p205-l2-queue-panel");
  const p205L2QueueBadgeEl = $("p205-l2-queue-badge");
  const p205L2QueueClearBtn = $("p205-l2-queue-clear-btn");
  const p205L2QueueListEl = $("p205-l2-queue-list");
  const p205L2BatchBtn = $("p205-l2-batch-btn");
  const p205L2BatchStatusEl = $("p205-l2-batch-status");

  const settingCaseLungBtn = $("setting-case-lung");
  const settingCaseCoBtn = $("setting-case-co");
  const settingModeRaVienBtn = $("setting-mode-ravien");
  const settingModeChuyenTuyenBtn = $("setting-mode-chuyentuyen");
  const reloadStaffBtn = $("reload-staff-btn");
  const staffStatusEl = $("staff-status");
  const copyDeptHeadBtn = $("copy-dept-head-btn");
  const clearSecretaryBtn = $("clear-secretary-btn");
  const settingsSaveBtn = $("settings-save-btn");
  const settingsResetBtn = $("settings-reset-btn");
  const settingsSaveStatusEl = $("settings-save-status");

  let activePatientId = null;
  let activeConsultationId = null;
  let activeRouteType = null;
  let activeWebOrigin = null;
  let capturedWebOrigin = null;
  let activeTabId = null;
  let userPinnedTab = false;
  let isAutofilling = false;
  let isConsultationAutofilling = false;
  let isCoverSheetBusy = false;
  let coverSheetChecked = false;
  let coverSheetSigned = false;
  let coverSheetAllSigned = false;
  let coverSheetPartial = false;
  let coverSheetSignerName = null;
  let coverSheetData = null;
  let coverSheetMucBData = null;
  let coverSheetMucAData = null;
  let mucALoading = false;
  let mucAChecked = false;
  let mucAError = null;
  let mucACheckSeq = 0;
  let mucABusy = false;
  let mucAPhase = null;
  let mucAActionSeq = 0;
  let mucADraftNgoaiKhoa = "";
  let mucADraftReasonOverride = null;
  let mucADraftDirty = false;
  let mucADraftSaved = false;
  let mucADraftTimer = null;
  let hydratedMucADraftPatientId = null;
  let mucADraftHydratingPatientId = null;
  let mucADraftWriteQueue = Promise.resolve();
  let mucADraftsCache = {};
  let mucADraftsCacheLoaded = false;
  let mucADraftWriteSeq = 0;
  let currentSigner = null;
  let coverSheetEditorUrl = null;
  let coverSheetActionSeq = 0;
  let patientAddress = null;
  let referralStatusMode = null;
  let referralState = {
    checked: false,
    busy: false,
    forms: null,
    allFourSigned: false,
    signedFormsCount: 0,
    existingFormsCount: 0,
    failedForm: null,
    hasExistingReferral: false,
    signed: false,
    soPhieu: null,
    hospitalName: null,
    signerName: null,
    directorTwoForms: null,
    patientName: null,
    maHoSo: null,
  };
  let referralActionSeq = 0;
  let directorBusy = false;
  let directorActionSeq = 0;
  let directorL2Queue = [];
  let directorL2BatchState = sanitizeDirectorL2BatchState(null);
  let directorQueueLoading = false;
  let directorQueueLazyLoaded = false;
  let directorQueueHeaderDirty = false;
  let directorQueueListDirty = true;
  let directorBatchStatusDirty = false;
  let directorBatchBusy = false;
  let directorQueueActionSeq = 0;
  let directorQueueListClickListener = null;
  let lastDirectorBatchStatusKey = "";
  let consultationExtractState = {
    checked: false,
    loading: false,
    busy: false,
    hasConsultations: false,
    hasUnsignedExtract: false,
    allSigned: false,
    targetConsultation: null,
    latestConsultation: null,
    signerName: null,
    error: null,
  };
  let consultationStatusSeq = 0;
  let consultationSignSeq = 0;
  let hasAuthToken = false;
  let currentSurgeryData = null;
  let savedSettings = { ...DEFAULT_DISCHARGE_SETTINGS };
  let hasSyncedSettingsOnce = false;
  let activeTemplateCase = savedSettings.templateCase;
  let activeDischargeMode = savedSettings.dischargeMode;
  let staffCatalog = [];
  let staffCatalogLoaded = false;
  let staffByCodeMap = new Map();
  let settingsPickersDirty = false;
  let saveTimer = null;
  let copyAddressTimer = null;
  let cleanedUp = false;
  let consultationLazyLoaded = false;
  let dischargeLazyLoaded = false;
  let chuyenVienHydrated = false;
  let chuyenVienHydrating = false;
  let addressFetchSeq = 0;
  let startupComplete = false;
  const preopDateOptions = buildPreopDateOptions(nowDate);
  let preopPipelineState = createDefaultPreopSessionState();
  let preopBusy = false;
  let preopBusyAction = null;
  let preopCareDateOffset = PREOP_CARE_DEFAULT_DATE_OFFSET;
  let preopMealDateOffset = PREOP_MEAL_DEFAULT_DATE_OFFSET;
  let activePreopTemplateCase = savedSettings.templateCase;
  let userSelectedPreopCase = false;
  let preopLazyLoaded = false;
  let preopActionSeq = 0;
  let preopHydratePromise = null;
  let activePatientResolvePromise = null;
  let p205L2Queue = [];
  let p205L2BatchState = sanitizeP205L2BatchState(null);
  let p205BatchBusy = false;
  let p205QueueLoading = false;
  let p205QueueActionSeq = 0;
  let p205QueueLazyLoaded = false;
  let p205QueueListDirty = true;
  let p205QueueHeaderDirty = false;
  let p205BatchStatusDirty = false;
  let p205QueueListClickListener = null;
  let p205SignedCache = {};
  let p205SignedCacheLoaded = false;
  let consultationExtractServerLoaded = false;
  let lastConsultationContextKey = "";

  const isClinicConsultationRoute = () => activeRouteType === "clinic_consultation";
  const isInpatientPatientContext = () =>
    Boolean(activePatientId && !isClinicConsultationRoute());
  const hasP205L2QueueUiElements = () => Boolean(p205L2QueuePanelEl || p205L2BatchBtn);
  const hasDirectorL2QueueUiElements = () =>
    Boolean(directorQueueSectionEl || directorQueueBatchBtn);
  const getActiveApiOrigin = () =>
    resolveHisOriginContext(activeWebOrigin || capturedWebOrigin)?.apiOrigin || HIS_API_ORIGIN;
  const isConsultationTabActive = () => ariaTabs.getActiveTab() === "consultation";
  const isDischargeTabActive = () => ariaTabs.getActiveTab() === "discharge";

  function hasPreopUiElements() {
    return Boolean(
      preopStageBadgeEl ||
        preopCareBtn ||
        preopEnemaBtn ||
        preopMedicineBtn ||
        preopCementBtn ||
        preopMealBtn
    );
  }

  function populatePreopDateSelect(selectEl, defaultOffset) {
    if (!selectEl) {
      return;
    }
    clearElement(selectEl);
    for (const opt of preopDateOptions) {
      const optionEl = createEl(doc, "option", null, opt.label);
      optionEl.value = String(opt.offset);
      if (opt.offset === defaultOffset) {
        optionEl.selected = true;
      }
      selectEl.appendChild(optionEl);
    }
    selectEl.value = String(defaultOffset);
  }

  populatePreopDateSelect(preopCareDateSelectEl, preopCareDateOffset);
  populatePreopDateSelect(preopMealDateSelectEl, preopMealDateOffset);

  function setBusyAttr(el, busy) {
    el?.setAttribute?.("aria-busy", busy ? "true" : "false");
  }

  function mountMucASectionForTab(tabName) {
    if (!mucASectionEl) {
      return;
    }
    const target = resolveMucAMountTarget({
      activeTab: tabName,
      isClinicRoute: isClinicConsultationRoute(),
    });
    if (!target) {
      mucASectionEl.hidden = true;
      return;
    }
    const targetSlot =
      target === MUC_A_MOUNT_SLOTS.CONSULTATION
        ? mucASlotConsultationEl
        : mucASlotDischargeEl;
    if (!targetSlot) {
      return;
    }
    if (mucASectionEl.parentNode !== targetSlot) {
      if (typeof targetSlot.moveBefore === "function") {
        try {
          targetSlot.moveBefore(mucASectionEl, null);
        } catch {
          targetSlot.appendChild(mucASectionEl);
        }
      } else {
        targetSlot.appendChild(mucASectionEl);
      }
    }
  }

  const ariaTabs = setupAriaTabs({
    tabList: tabListEl,
    tabs: [
      { name: "discharge", tabEl: tabDischargeBtn, panelEl: panelDischargeEl },
      { name: "consultation", tabEl: tabConsultationBtn, panelEl: panelConsultationEl },
    ],
    initialTab: "discharge",
    onSelect: (tabName, { userInitiated }) => {
      if (activeRouteType !== null) {
        mountMucASectionForTab(tabName);
      }
      if (userInitiated) {
        userPinnedTab = true;
      }
      if (startupComplete && tabName === "consultation") {
        hydrateTab2Content({ includeAddress: false });
      }
      if (startupComplete && tabName === "discharge") {
        if (hasDirectorL2QueueUiElements()) {
          if (directorQueueHeaderDirty || directorQueueListDirty) {
            const display = syncDirectorL2QueueUI({ renderList: directorQueueListDirty });
            if (directorBatchStatusDirty) {
              directorBatchStatusDirty = false;
              renderDirectorBatchSnapshotStatus({ display });
            }
          }
          if (!directorQueueLazyLoaded && runtime?.sendMessage) {
            directorQueueLazyLoaded = true;
            void hydrateDirectorL2QueueState();
          }
        }
        if (
          !dischargeLazyLoaded &&
          !isClinicConsultationRoute() &&
          hasAuthToken &&
          (activePatientId || activeConsultationId)
        ) {
          dischargeLazyLoaded = true;
          const tab1Tasks = [
            !coverSheetChecked && !mucALoading ? hydrateCoverSheetStatus() : null,
            hydrateReferralStatus(),
          ].filter(Boolean);
          if (tab1Tasks.length > 0) {
            void Promise.allSettled(tab1Tasks);
          }
        }
      }
    },
  });

  function sendRuntimeRpc(type, payload = {}) {
    if (!runtime?.sendMessage) {
      return Promise.resolve(null);
    }
    const targetOrigin = activeWebOrigin || capturedWebOrigin;
    return Promise.resolve(
      runtime.sendMessage({
        type,
        ...payload,
        ...(targetOrigin ? { hisOrigin: targetOrigin } : {}),
      })
    ).then((response) => {
      if (!NON_AUTH_RPC_TYPES.has(type) && response?.ok === true) {
        hasAuthToken = true;
        setAuthErrorBanner(null);
      }
      return response;
    });
  }

  function syncOriginChipUI() {
    if (!originChipEl) {
      return;
    }
    const label = formatOriginHostLabel(activeWebOrigin);
    originChipEl.textContent = label;
    originChipEl.hidden = !label;
  }

  function getCoverSheetDisplayState(overrides = {}) {
    return computeCoverSheetDisplay({
      checked: coverSheetChecked,
      busy: isCoverSheetBusy,
      signed: coverSheetSigned,
      allSigned: coverSheetAllSigned,
      partial: coverSheetPartial,
      signerName: coverSheetSignerName,
      currentSigner,
      directorCode: savedSettings.hospitalDirectorCode,
      directorName: savedSettings.hospitalDirectorName,
      coverSheet: coverSheetData,
      mucB: coverSheetMucBData,
      ...overrides,
    });
  }

  function syncCoverSheetUI() {
    const display = getCoverSheetDisplayState();

    if (coverSheetBadgeEl) {
      coverSheetBadgeEl.textContent = display.badgeText;
      coverSheetBadgeEl.className = `badge ${display.badgeTone}`;
    }
    if (coverSheetP478BadgeEl) {
      coverSheetP478BadgeEl.textContent = display.p478Badge.text;
      coverSheetP478BadgeEl.className = `badge ${display.p478Badge.tone}`;
    }
    if (coverSheetMucBBadgeEl) {
      coverSheetMucBBadgeEl.textContent = display.mucBBadge.text;
      coverSheetMucBBadgeEl.className = `badge ${display.mucBBadge.tone}`;
    }

    if (coverSheetSignerEl) {
      coverSheetSignerEl.textContent = `Người ký: ${display.signerSummaryText}`;
    }

    const hasPatient = isInpatientPatientContext();
    if (coverSheetSignBtn) {
      coverSheetSignBtn.disabled = !hasPatient || isCoverSheetBusy || display.allSigned;
      coverSheetSignBtn.textContent = display.buttonText;
      setBusyAttr(coverSheetSignBtn, isCoverSheetBusy);
    }
  }

  function getResolvedMucAReason() {
    if (mucADraftReasonOverride !== null) {
      return mucADraftReasonOverride;
    }
    return extractReasonFromNgoaiKhoa(mucADraftNgoaiKhoa);
  }

  function getMucADisplayState(precomputedReason) {
    return computeMucADisplay({
      checked: mucAChecked,
      loading: mucALoading,
      busy: mucABusy,
      phase: mucAPhase,
      error: mucAError,
      mucA: coverSheetMucAData,
      ngoaiKhoaText: mucADraftNgoaiKhoa,
      reasonText:
        typeof precomputedReason === "string" ? precomputedReason : getResolvedMucAReason(),
      reasonOverridden: mucADraftReasonOverride !== null,
      hasDraft: mucADraftSaved || mucADraftDirty,
    });
  }

  function syncMucAUI(precomputedReason) {
    const display = getMucADisplayState(precomputedReason);
    mountMucASectionForTab(ariaTabs.getActiveTab());

    if (mucASectionEl) {
      mucASectionEl.hidden = isClinicConsultationRoute();
      mucASectionEl.className = display.compactCard
        ? "consultation-section muc-a-section is-signed-compact"
        : "consultation-section muc-a-section";
    }
    if (mucABadgeEl) {
      mucABadgeEl.textContent = display.badgeText;
      mucABadgeEl.className = `badge ${display.badgeTone}`;
    }
    if (mucAInfoEl) {
      mucAInfoEl.textContent = display.infoText;
    }
    const hasInpatient = isInpatientPatientContext();
    const hasContext = !isClinicConsultationRoute() && Boolean(activePatientId || activeConsultationId);
    if (mucACheckBtn) {
      mucACheckBtn.disabled = !hasContext || mucALoading || mucABusy;
    }
    if (mucAFormBodyEl) {
      mucAFormBodyEl.hidden = !display.showForm;
    }
    if (mucADraftStatusEl) {
      mucADraftStatusEl.hidden = !display.showDraftIndicator;
      mucADraftStatusEl.textContent = mucADraftDirty ? "Đang lưu nháp..." : "Đã lưu nháp";
    }
    if (mucAClearBtn) {
      mucAClearBtn.hidden = !display.showClearButton;
      mucAClearBtn.disabled = mucABusy;
    }
    if (mucANgoaiKhoaInput) {
      mucANgoaiKhoaInput.disabled = mucABusy;
    }
    if (mucAReasonGroupEl) {
      mucAReasonGroupEl.hidden = !display.reasonVisible;
    }
    if (mucAReasonModeEl) {
      mucAReasonModeEl.textContent = display.reasonOverridden ? "(Đã sửa)" : "(Tự tách)";
    }
    if (mucAReasonResetBtn) {
      mucAReasonResetBtn.hidden = !display.reasonOverridden;
      mucAReasonResetBtn.disabled = mucABusy;
    }
    if (mucAReasonCounterEl) {
      mucAReasonCounterEl.hidden = !display.showReasonCounter;
      mucAReasonCounterEl.textContent = `${display.reasonCharCount}/${MUC_A_REASON_MAX_LENGTH}`;
      mucAReasonCounterEl.className = display.reasonOverLimit
        ? "muc-a-reason-counter is-over-limit"
        : "muc-a-reason-counter";
    }
    if (mucAReasonInput) {
      mucAReasonInput.disabled = mucABusy;
      const reasonClasses = ["text-input", "muc-a-reason-input"];
      if (display.reasonOverridden) {
        reasonClasses.push("is-overridden");
      }
      if (display.reasonOverLimit) {
        reasonClasses.push("is-over-limit");
      }
      mucAReasonInput.className = reasonClasses.join(" ");
    }
    if (mucARunBtn) {
      mucARunBtn.hidden = !display.showForm;
      mucARunBtn.disabled = !hasInpatient || !display.canSubmit;
      mucARunBtn.textContent = display.submitButtonText;
      setBusyAttr(mucARunBtn, mucABusy);
    }
    if (mucAOpenBtn) {
      mucAOpenBtn.disabled = !hasInpatient;
      mucAOpenBtn.textContent = display.openButtonText;
      mucAOpenBtn.className = display.openButtonCompact
        ? "btn btn-secondary muc-a-open-btn is-compact"
        : "btn btn-secondary muc-a-open-btn";
    }
  }

  function applyCoverSheetPayload(payload, { checked = true, partial = false } = {}) {
    if (!payload || typeof payload !== "object") {
      return;
    }
    coverSheetChecked = checked;
    coverSheetPartial = Boolean(partial);

    const twoLevelKeys = [
      "requiredLevels",
      "level1Signed",
      "level2Signed",
      "level2Skipped",
      "signedLevelsCount",
      "level1SignerName",
      "level1SignerId",
      "level2SignerName",
      "level2SignerId",
      "signerName",
      "signerId",
      "lichSuKyId",
      "trangThai",
      "editorUrl",
      "signed",
    ];
    const baseCoverSheet =
      payload.coverSheet && typeof payload.coverSheet === "object"
        ? { ...payload.coverSheet }
        : {};
    let hasCoverSheetField = Boolean(
      payload.coverSheet && typeof payload.coverSheet === "object"
    );
    for (const key of twoLevelKeys) {
      if (payload[key] !== undefined && baseCoverSheet[key] === undefined) {
        baseCoverSheet[key] = payload[key];
        hasCoverSheetField = true;
      }
    }
    coverSheetData = hasCoverSheetField ? baseCoverSheet : null;
    coverSheetMucBData = payload.mucB ?? null;
    if ("mucA" in payload) {
      coverSheetMucAData = payload.mucA ?? null;
      mucAChecked = Boolean(checked);
      mucALoading = false;
      mucAError = null;
    }

    const hasExplicitTwoLevel = Boolean(
      coverSheetData &&
        (coverSheetData.requiredLevels !== undefined ||
          coverSheetData.level1Signed !== undefined ||
          coverSheetData.level2Signed !== undefined ||
          coverSheetData.level2Skipped !== undefined)
    );
    const isCoverSheetTwoLevelIncomplete = Boolean(
      hasExplicitTwoLevel &&
        coverSheetData.requiredLevels !== 1 &&
        coverSheetData.level2Skipped !== true &&
        coverSheetData.level1Signed === true &&
        coverSheetData.level2Signed !== true
    );
    const rawCoverSheetSigned = Boolean(coverSheetData?.signed ?? payload.signed);
    coverSheetSigned = isCoverSheetTwoLevelIncomplete ? false : rawCoverSheetSigned;
    if (partial || isCoverSheetTwoLevelIncomplete) {
      coverSheetAllSigned = false;
    } else if ("allSigned" in payload) {
      coverSheetAllSigned = Boolean(payload.allSigned);
    } else if (coverSheetMucBData?.exists) {
      coverSheetAllSigned = Boolean(coverSheetSigned && coverSheetMucBData.signed);
    } else {
      coverSheetAllSigned = coverSheetSigned;
    }
    coverSheetSignerName = payload.signerName ?? coverSheetData?.signerName ?? null;
    if (payload.currentSigner) {
      currentSigner = payload.currentSigner;
    }
    if (payload.editorUrl || coverSheetData?.editorUrl) {
      coverSheetEditorUrl = payload.editorUrl ?? coverSheetData?.editorUrl;
    }
    syncCoverSheetUI();
    syncMucAUI();
    if (
      isInpatientPatientContext() &&
      mucANgoaiKhoaInput &&
      coverSheetMucAData?.exists &&
      !coverSheetMucAData?.signed &&
      hydratedMucADraftPatientId !== activePatientId &&
      mucADraftHydratingPatientId !== activePatientId
    ) {
      void hydrateMucADraft(activePatientId);
    }
  }

  function syncPatientAddressUI() {
    const hasAddress = Boolean(patientAddress);
    if (patientAddressValueEl) {
      patientAddressValueEl.textContent = hasAddress ? patientAddress : "Chưa tải địa chỉ";
      patientAddressValueEl.className = hasAddress
        ? "patient-address-value"
        : "patient-address-value field-muted";
    }
    if (copyAddressBtn) {
      copyAddressBtn.disabled = !hasAddress || !activePatientId;
    }
  }

  function getDirectorDisplayState() {
    return computeDirectorTwoFormsDisplay({
      checked: referralState.checked,
      busy: directorBusy,
      directorTwoForms: referralState.directorTwoForms,
      directorCode: savedSettings.hospitalDirectorCode,
      directorName: savedSettings.hospitalDirectorName,
    });
  }

  function getFourFormsDisplayState(overrides = {}) {
    return computeFourFormsDisplay({
      ...referralState,
      dischargeMode: activeDischargeMode,
      ...overrides,
    });
  }

  function isActivePatientInDirectorQueue() {
    if (!activePatientId || !Array.isArray(directorL2Queue)) {
      return false;
    }
    const targetId = String(activePatientId).trim();
    return Boolean(targetId && directorL2Queue.some((item) => String(item?.patientId ?? "") === targetId));
  }

  function syncDirectorUI() {
    const directorDisplay = getDirectorDisplayState();
    const hasQueueUi = hasDirectorL2QueueUiElements();
    const hasInpatient = isInpatientPatientContext();
    const isBatchLocked = Boolean(directorBatchBusy || directorL2BatchState.running);

    if (directorQueueSignerEl) {
      directorQueueSignerEl.textContent = `Người ký: ${directorDisplay.directorSignerLabel}`;
    }

    if (directorSignGroupEl) {
      directorSignGroupEl.hidden = hasQueueUi && !hasInpatient;
    }

    if (directorSignInfoEl) {
      const toneClass =
        directorDisplay.statusTone === "badge-ok"
          ? "tone-ok"
          : directorDisplay.statusTone === "badge-warn"
            ? "tone-warn"
            : "tone-muted";
      directorSignInfoEl.textContent = directorDisplay.statusText;
      directorSignInfoEl.className = `director-sign-info ${toneClass}`;
    }

    if (directorQueueEnqueueBtn) {
      const showEnqueue = Boolean(hasInpatient && directorDisplay.canEnqueue);
      const isQueued = showEnqueue && isActivePatientInDirectorQueue();
      directorQueueEnqueueBtn.hidden = !showEnqueue;
      directorQueueEnqueueBtn.disabled =
        !showEnqueue || isQueued || directorQueueLoading || isBatchLocked;
      directorQueueEnqueueBtn.textContent = isQueued ? "✓ Đã lưu" : "+ Lưu DS";
      directorQueueEnqueueBtn.className = isQueued
        ? "btn-link director-queue-enqueue-btn is-queued"
        : "btn-link director-queue-enqueue-btn";
    }

    if (directorSignBtn) {
      directorSignBtn.hidden = false;
      directorSignBtn.disabled = !hasInpatient || directorDisplay.disabled || isBatchLocked;
      directorSignBtn.textContent = hasQueueUi
        ? directorDisplay.inlineButtonText
        : directorDisplay.buttonText;
      setBusyAttr(directorSignBtn, directorBusy);
    }
  }

  function syncReferralUI() {
    const mode = normalizeDischargeMode(activeDischargeMode);
    const isRaVien = mode === DISCHARGE_MODES.RA_VIEN;
    const display = getFourFormsDisplayState({ dischargeMode: mode });

    if (referralSectionEl) {
      referralSectionEl.className = isRaVien
        ? "referral-section"
        : "referral-section referral-section-emphasized";
    }

    if (referralTitleEl) {
      referralTitleEl.textContent = display.titleText;
    }

    if (referralBadgeEl) {
      referralBadgeEl.textContent = display.headerBadgeText;
      referralBadgeEl.className = `badge ${display.headerBadgeTone}`;
    }

    const sharedSubBadgeEntries = [
      [referralP036BadgeEl, display.subBadges.P036],
      [referralP060BadgeEl, display.subBadges.P060],
      [referralP1324BadgeEl, display.subBadges.P1324],
    ];
    for (const [badgeEl, descriptor] of sharedSubBadgeEntries) {
      if (badgeEl && descriptor) {
        badgeEl.textContent = descriptor.text;
        badgeEl.className = `badge ${descriptor.tone}`;
        badgeEl.title = descriptor.tooltip ?? "";
      }
    }

    if (referralP025BadgeEl) {
      referralP025BadgeEl.hidden = !isRaVien;
      if (display.subBadges.P025) {
        referralP025BadgeEl.textContent = display.subBadges.P025.text;
        referralP025BadgeEl.className = `badge ${display.subBadges.P025.tone}`;
        referralP025BadgeEl.title = display.subBadges.P025.tooltip ?? "";
      }
    }
    if (referralP054BadgeEl) {
      referralP054BadgeEl.hidden = isRaVien;
      if (display.subBadges.P054) {
        referralP054BadgeEl.textContent = display.subBadges.P054.text;
        referralP054BadgeEl.className = `badge ${display.subBadges.P054.tone}`;
        referralP054BadgeEl.title = display.subBadges.P054.tooltip ?? "";
      }
    }

    if (referralInfoEl) {
      clearElement(referralInfoEl);
      if (isRaVien) {
        const p025 = referralState.forms?.P025;
        if (referralState.checked && p025?.exists) {
          const totalCount = Number(p025.totalCount) || 0;
          const signedCount = Number(p025.signedCount) || 0;
          referralInfoEl.appendChild(
            createEl(
              doc,
              "div",
              null,
              `Đơn thuốc (P025): ${totalCount} đơn (${signedCount}/${totalCount} đã ký)`
            )
          );
          referralInfoEl.appendChild(
            createEl(
              doc,
              "div",
              null,
              "Người ký: Tài khoản HIS đang đăng nhập (quyền cấp 1)"
            )
          );
        } else if (referralState.checked && !p025?.exists) {
          referralInfoEl.textContent =
            "Chưa có Đơn thuốc (P025) — kiểm tra lại xem đã kê đơn chưa (vẫn bấm gán ký các tờ khác được)";
        } else {
          referralInfoEl.textContent = "Chưa có thông tin 4 tờ ra viện";
        }
      } else {
        const hasDetails = Boolean(
          referralState.hasExistingReferral ||
          referralState.soPhieu ||
          referralState.hospitalName ||
          referralState.signerName
        );
        if (hasDetails) {
          referralInfoEl.appendChild(
            createEl(doc, "div", null, `Số phiếu: ${referralState.soPhieu || "Chưa có"}`)
          );
          referralInfoEl.appendChild(
            createEl(doc, "div", null, `Viện chuyển đến: ${referralState.hospitalName || "Chưa có"}`)
          );
          referralInfoEl.appendChild(
            createEl(
              doc,
              "div",
              null,
              `Người ký KCV: ${referralState.signerName || "Theo cài đặt (KCV 2202)"}`
            )
          );
        } else if (referralState.checked && !referralState.hasExistingReferral) {
          referralInfoEl.textContent = "P054 chưa tạo — tự tạo trên HIS trước khi gán ký";
        } else {
          referralInfoEl.textContent = "Chưa có thông tin 4 tờ chuyển tuyến";
        }
      }
    }

    const hasPatient = isInpatientPatientContext();
    const signDisabled = !hasPatient || referralState.busy || display.allFourSigned;
    if (dischargeSignBtn) {
      dischargeSignBtn.hidden = !isRaVien;
      dischargeSignBtn.disabled = signDisabled;
      dischargeSignBtn.textContent = isRaVien ? display.buttonText : "Gán kí 4 tờ ra viện";
      setBusyAttr(dischargeSignBtn, referralState.busy);
    }
    if (referralSignBtn) {
      referralSignBtn.hidden = isRaVien;
      referralSignBtn.disabled = signDisabled;
      referralSignBtn.textContent = !isRaVien ? display.buttonText : "Gán kí 4 tờ chuyển tuyến";
      setBusyAttr(referralSignBtn, referralState.busy);
    }
    syncDirectorUI();
  }

  function applyReferralPayload(
    payload,
    { checked = true, failedForm = undefined, mode = undefined } = {}
  ) {
    if (!payload || typeof payload !== "object") {
      return;
    }
    const addrText = normalizeAddressText(payload.patientAddress);
    if (addrText) {
      addressFetchSeq += 1;
      patientAddress = addrText;
      syncPatientAddressUI();
    }

    const payloadMode = normalizeDischargeMode(mode ?? payload.mode ?? activeDischargeMode);
    const isRaVienPayload =
      (mode ?? payload.mode) !== undefined && payloadMode === DISCHARGE_MODES.RA_VIEN;

    const prevForms = referralState.forms ?? null;
    const incomingForms = payload.forms ?? prevForms ?? null;
    const mergedForms =
      isRaVienPayload &&
      incomingForms &&
      !incomingForms.P054?.exists &&
      prevForms?.P054?.exists
        ? { ...incomingForms, P054: prevForms.P054 }
        : incomingForms;

    const nextChecked = Boolean(checked);
    const nextFailedForm = failedForm !== undefined ? failedForm : referralState.failedForm;
    const nextDisplay = getFourFormsDisplayState({
      checked: nextChecked,
      forms: mergedForms,
      failedForm: nextFailedForm,
    });

    const preserveP054Meta =
      isRaVienPayload && !payload.hasExistingReferral && !incomingForms?.P054?.exists;

    referralState = {
      ...referralState,
      checked: nextChecked,
      forms: mergedForms,
      allFourSigned: nextDisplay.allFourSigned,
      signedFormsCount:
        typeof payload.signedFormsCount === "number"
          ? payload.signedFormsCount
          : referralState.signedFormsCount,
      existingFormsCount:
        typeof payload.existingFormsCount === "number"
          ? payload.existingFormsCount
          : referralState.existingFormsCount,
      failedForm: nextFailedForm,
      hasExistingReferral: preserveP054Meta
        ? referralState.hasExistingReferral
        : Boolean(payload.hasExistingReferral || mergedForms?.P054?.exists || payload.signed),
      signed: preserveP054Meta
        ? referralState.signed
        : Boolean(payload.signed ?? mergedForms?.P054?.signed),
      soPhieu: preserveP054Meta ? referralState.soPhieu : (payload.soPhieu ?? null),
      hospitalName: preserveP054Meta ? referralState.hospitalName : (payload.hospitalName ?? null),
      signerName: preserveP054Meta
        ? referralState.signerName
        : payload.signerName ??
          mergedForms?.P054?.signerName ??
          payload.assignedDirectorSigner?.ten ??
          payload.assignedDirectorSigner?.display ??
          payload.assignedSigner?.ten ??
          payload.assignedSigner?.display ??
          null,
      directorTwoForms:
        payload.directorTwoForms !== undefined
          ? payload.directorTwoForms
          : referralState.directorTwoForms,
      patientName:
        typeof payload.patientName === "string" && payload.patientName.trim() !== ""
          ? payload.patientName.trim()
          : referralState.patientName,
      maHoSo:
        typeof payload.maHoSo === "string" && payload.maHoSo.trim() !== ""
          ? payload.maHoSo.trim()
          : referralState.maHoSo,
    };
    if (payload.chuyenVienLoaded === false) {
      chuyenVienHydrated = Boolean(chuyenVienHydrated);
    } else {
      chuyenVienHydrated = true;
    }
    syncReferralUI();
  }

  function syncConsultationUI() {
    const hasContext = Boolean(activePatientId || activeConsultationId);
    if (consultAutofillBtn) {
      consultAutofillBtn.disabled = !hasContext || isConsultationAutofilling;
      consultAutofillBtn.textContent = isConsultationAutofilling
        ? "Đang điền Hội chẩn..."
        : "Điền thông tin Hội chẩn";
      setBusyAttr(consultAutofillBtn, isConsultationAutofilling);
    }
  }

  function syncConsultationExtractUI() {
    const display = computeConsultationExtractDisplay({
      ...consultationExtractState,
      queue: p205L2Queue,
    });
    if (consultExtractBadgeEl) {
      consultExtractBadgeEl.textContent = display.badgeText;
      consultExtractBadgeEl.className = `badge ${display.badgeTone}`;
    }
    if (consultExtractInfoEl) {
      consultExtractInfoEl.textContent = display.infoText;
    }
    const hasContext = Boolean(activePatientId || activeConsultationId);
    if (consultExtractCheckBtn) {
      consultExtractCheckBtn.disabled =
        !hasContext || Boolean(consultationExtractState.loading) || display.busy;
    }
    if (consultExtractEnqueueBtn) {
      consultExtractEnqueueBtn.hidden = !(hasContext && display.canEnqueueL2);
      consultExtractEnqueueBtn.disabled =
        !(hasContext && display.canEnqueueL2) || display.inQueue || p205QueueLoading;
      consultExtractEnqueueBtn.textContent = display.inQueue ? "Đã lưu DS" : "+ Lưu DS";
    }
    if (consultExtractSignBtn) {
      consultExtractSignBtn.hidden = false;
      consultExtractSignBtn.disabled = !hasContext || !display.canSign || display.busy;
      consultExtractSignBtn.textContent = display.buttonText;
      consultExtractSignBtn.title = display.buttonTitle;
      setBusyAttr(consultExtractSignBtn, Boolean(consultationExtractState.busy));
    }
  }

  function renderP205L2BatchStatus(type, message) {
    renderStatusBox(p205L2BatchStatusEl, type, message);
  }

  function getP205L2ItemStatusMeta(item) {
    if (item.status === P205_L2_ITEM_STATUSES.RUNNING) {
      return { text: "Đang xử lý", cls: "p205-l2-status-tag badge-warn" };
    }
    if (item.status === P205_L2_ITEM_STATUSES.WAITING_L1_DIGITAL) {
      return { text: "Chờ ký số C1", cls: "p205-l2-status-tag badge-warn" };
    }
    if (item.status === P205_L2_ITEM_STATUSES.ERROR) {
      return {
        text: item.lastMessage ? `Lỗi: ${item.lastMessage}` : "Lỗi",
        cls: "p205-l2-status-tag badge-error",
      };
    }
    return { text: "Chờ", cls: "p205-l2-status-tag badge-muted" };
  }

  function syncP205L2QueueRowControls(disabled) {
    const btns = p205L2QueueListEl?.querySelectorAll?.(".p205-l2-remove-btn");
    if (!btns) {
      return;
    }
    const nextDisabled = Boolean(disabled);
    for (const btn of btns) {
      btn.disabled = nextDisabled;
    }
  }

  function renderDirectorL2BatchStatus(type, message) {
    const nextKey = `${type ?? ""}|${message ?? ""}`;
    if (nextKey === lastDirectorBatchStatusKey) {
      return;
    }
    lastDirectorBatchStatusKey = nextKey;
    renderStatusBox(directorQueueBatchStatusEl, type, message);
  }

  function syncDirectorL2QueueRowControls(disabled) {
    const btns = directorQueueListEl?.querySelectorAll?.(".director-queue-remove-btn");
    if (!btns) {
      return;
    }
    const nextDisabled = Boolean(disabled);
    for (const btn of btns) {
      btn.disabled = nextDisabled;
    }
  }

  function captureDirectorListFocus() {
    if (!directorQueueListEl || !doc?.activeElement) {
      return null;
    }
    const activeEl = doc.activeElement;
    if (typeof directorQueueListEl.contains === "function" && !directorQueueListEl.contains(activeEl)) {
      return null;
    }
    const patientId = activeEl.getAttribute?.("data-patient-id");
    if (!patientId) {
      return null;
    }
    const cls = String(activeEl.className ?? "");
    const role = cls.includes("director-queue-remove-btn")
      ? "remove"
      : cls.includes("director-queue-open-btn")
        ? "open"
        : null;
    return role ? { patientId, role } : null;
  }

  function restoreDirectorListFocus(snapshot) {
    if (!snapshot || !directorQueueListEl) {
      return;
    }
    const selector =
      snapshot.role === "remove" ? ".director-queue-remove-btn" : ".director-queue-open-btn";
    const candidates = directorQueueListEl.querySelectorAll?.(selector);
    if (!candidates) {
      return;
    }
    for (const btn of candidates) {
      if (btn.getAttribute?.("data-patient-id") === snapshot.patientId && !btn.disabled) {
        btn.focus?.();
        return;
      }
    }
  }

  function focusAfterDirectorRowRemoval(removedIndex) {
    const remainingButtons = Array.from(
      directorQueueListEl?.querySelectorAll?.(".director-queue-remove-btn") ?? []
    ).filter((btn) => !btn.disabled);
    if (remainingButtons.length > 0) {
      const targetIdx = Math.min(Math.max(0, removedIndex), remainingButtons.length - 1);
      remainingButtons[targetIdx]?.focus?.();
      return;
    }
    if (directorQueueEnqueueBtn && !directorQueueEnqueueBtn.hidden && !directorQueueEnqueueBtn.disabled) {
      directorQueueEnqueueBtn.focus?.();
      return;
    }
    if (directorSignBtn && !directorSignBtn.hidden && !directorSignBtn.disabled) {
      directorSignBtn.focus?.();
      return;
    }
    directorQueueListEl?.focus?.();
  }

  function commitDirectorListContent(node) {
    const prevScrollTop = directorQueueListEl.scrollTop;
    const focusSnapshot = captureDirectorListFocus();
    if (typeof directorQueueListEl.replaceChildren === "function") {
      directorQueueListEl.replaceChildren(node);
    } else {
      clearElement(directorQueueListEl);
      directorQueueListEl.appendChild(node);
    }
    if (typeof prevScrollTop === "number") {
      directorQueueListEl.scrollTop = prevScrollTop;
    }
    restoreDirectorListFocus(focusSnapshot);
  }

  function renderDirectorL2QueueList(isLocked) {
    if (!directorQueueListEl) {
      return;
    }
    if (!Array.isArray(directorL2Queue) || directorL2Queue.length === 0) {
      commitDirectorListContent(
        createEl(
          doc,
          "div",
          "director-queue-empty",
          "Chưa có bệnh nhân chờ gán kí Thủ trưởng (tự lưu sau khi gán kí 4 tờ)"
        )
      );
      return;
    }

    const fragment =
      typeof doc.createDocumentFragment === "function" ? doc.createDocumentFragment() : null;
    if (!fragment) {
      clearElement(directorQueueListEl);
    }
    const parent = fragment ?? directorQueueListEl;

    for (const item of directorL2Queue) {
      const rowDisplay = computeDirectorL2QueueRowDisplay(item, {
        activePatientId,
        running: Boolean(directorL2BatchState.running || directorBatchBusy),
        currentBatchPatientId: directorL2BatchState.currentPatientId,
      });
      const row = createEl(
        doc,
        "div",
        rowDisplay.isCurrent ? "director-queue-row is-current-patient" : "director-queue-row"
      );
      row.setAttribute?.("role", "listitem");
      row.setAttribute?.("data-patient-id", rowDisplay.patientId);

      const body = createEl(doc, "div", "director-queue-row-body");
      const titleRow = createEl(doc, "div", "director-queue-row-title");
      const openBtn = createEl(doc, "button", "director-queue-open-btn", rowDisplay.displayName);
      openBtn.type = "button";
      openBtn.setAttribute?.("data-patient-id", rowDisplay.patientId);
      openBtn.setAttribute?.("aria-label", rowDisplay.openAriaLabel);
      openBtn.title = "Mở chi tiết bệnh nhân trên HIS";
      titleRow.appendChild(openBtn);

      const statusTag = createEl(
        doc,
        "span",
        `director-queue-status-tag ${rowDisplay.statusTone}`,
        rowDisplay.statusLabel
      );
      titleRow.appendChild(statusTag);
      body.appendChild(titleRow);

      if (rowDisplay.metaText) {
        body.appendChild(createEl(doc, "div", "director-queue-row-meta", rowDisplay.metaText));
      }

      if (Array.isArray(rowDisplay.formPills) && rowDisplay.formPills.length > 0) {
        const pillsWrap = createEl(doc, "div", "director-queue-pills");
        for (const pill of rowDisplay.formPills) {
          const pillEl = createEl(
            doc,
            "span",
            `director-form-pill ${pill.tone}`,
            pill.text
          );
          pillEl.title = pill.tooltip ?? "";
          pillsWrap.appendChild(pillEl);
        }
        body.appendChild(pillsWrap);
      }

      if (rowDisplay.lastMessage) {
        body.appendChild(
          createEl(doc, "div", "director-queue-row-meta", rowDisplay.lastMessage)
        );
      }

      row.appendChild(body);

      const removeBtn = createEl(doc, "button", "director-queue-remove-btn", "×");
      removeBtn.type = "button";
      removeBtn.disabled = Boolean(isLocked || rowDisplay.removeDisabled);
      removeBtn.setAttribute?.("data-patient-id", rowDisplay.patientId);
      removeBtn.setAttribute?.("aria-label", rowDisplay.removeAriaLabel);
      row.appendChild(removeBtn);

      parent.appendChild(row);
    }

    if (fragment) {
      commitDirectorListContent(fragment);
    }
  }

  function syncDirectorL2QueueUI({ renderList = true } = {}) {
    if (!hasDirectorL2QueueUiElements()) {
      return null;
    }
    if (renderList) {
      directorQueueListDirty = true;
    }
    if (!isDischargeTabActive()) {
      directorQueueHeaderDirty = true;
      return null;
    }
    directorQueueHeaderDirty = false;
    const isBusy = directorBatchBusy || directorQueueLoading;
    const display = computeDirectorL2QueueDisplay({
      queue: directorL2Queue,
      batchState: directorL2BatchState,
      hasAuthToken,
      loading: isBusy,
      batchStateSanitized: true,
      directorCode: savedSettings.hospitalDirectorCode,
      directorName: savedSettings.hospitalDirectorName,
    });
    if (directorQueueBadgeEl) {
      directorQueueBadgeEl.textContent = display.badgeText;
      directorQueueBadgeEl.className = `badge ${display.badgeTone}`;
    }
    if (directorQueueSignerEl) {
      directorQueueSignerEl.textContent = `Người ký: ${display.directorSignerLabel}`;
    }
    if (directorQueueClearBtn) {
      directorQueueClearBtn.hidden = display.count === 0;
      directorQueueClearBtn.disabled = !display.canClear || isBusy;
    }
    if (directorQueueProgressEl) {
      directorQueueProgressEl.hidden = !display.progressVisible;
      directorQueueProgressEl.setAttribute?.("aria-valuenow", String(display.progressPercent));
      directorQueueProgressEl.setAttribute?.("aria-valuetext", display.progressValueText);
    }
    if (directorQueueProgressFillEl) {
      if (directorQueueProgressFillEl.style) {
        directorQueueProgressFillEl.style.width = `${display.progressPercent}%`;
      }
    }
    if (directorQueueBatchBtn) {
      directorQueueBatchBtn.disabled = !display.canRunBatch;
      directorQueueBatchBtn.textContent = display.buttonText;
      setBusyAttr(directorQueueBatchBtn, Boolean(directorBatchBusy || directorL2BatchState.running));
    }
    const isLocked = Boolean(display.running || isBusy);
    if (directorQueueListDirty) {
      directorQueueListDirty = false;
      renderDirectorL2QueueList(isLocked);
    } else {
      syncDirectorL2QueueRowControls(isLocked);
    }
    syncDirectorUI();
    return display;
  }

  function renderDirectorBatchSnapshotStatus({ recovered = false, display = null } = {}) {
    const resolvedDisplay =
      display ??
      computeDirectorL2QueueDisplay({
        queue: directorL2Queue,
        batchState: directorL2BatchState,
        hasAuthToken,
        loading: directorBatchBusy || directorQueueLoading,
        batchStateSanitized: true,
        directorCode: savedSettings.hospitalDirectorCode,
        directorName: savedSettings.hospitalDirectorName,
      });
    if (directorL2BatchState.running) {
      renderDirectorL2BatchStatus("info", resolvedDisplay.summaryText);
    } else if (recovered) {
      renderDirectorL2BatchStatus(
        "warning",
        "Phiên chạy hàng loạt trước bị gián đoạn — các ca còn lại đã sẵn sàng chạy tiếp."
      );
    } else if (directorL2BatchState.authStopped) {
      renderDirectorL2BatchStatus("error", resolvedDisplay.summaryText);
    } else if (directorL2BatchState.finishedAt !== null && directorL2BatchState.total > 0) {
      const tone =
        directorL2BatchState.failedCount > 0 ||
        directorL2BatchState.waitingL1Count > 0 ||
        directorL2BatchState.partialCount > 0
          ? "warning"
          : "success";
      renderDirectorL2BatchStatus(tone, resolvedDisplay.summaryText);
    } else if (!hasAuthToken && directorL2Queue.length > 0) {
      renderDirectorL2BatchStatus("info", resolvedDisplay.summaryText);
    }
  }

  function commitP205ListContent(node) {
    const prevScrollTop = p205L2QueueListEl.scrollTop;
    if (typeof p205L2QueueListEl.replaceChildren === "function") {
      p205L2QueueListEl.replaceChildren(node);
    } else {
      clearElement(p205L2QueueListEl);
      p205L2QueueListEl.appendChild(node);
    }
    if (typeof prevScrollTop === "number") {
      p205L2QueueListEl.scrollTop = prevScrollTop;
    }
  }

  function renderP205L2QueueList(isRunning) {
    if (!p205L2QueueListEl) {
      return;
    }
    if (!Array.isArray(p205L2Queue) || p205L2Queue.length === 0) {
      commitP205ListContent(
        createEl(
          doc,
          "div",
          "p205-l2-empty",
          "Chưa có bệnh nhân chờ ký Chủ tọa (tự lưu sau khi gán ký C1)"
        )
      );
      return;
    }

    const fragment =
      typeof doc.createDocumentFragment === "function" ? doc.createDocumentFragment() : null;
    if (!fragment) {
      clearElement(p205L2QueueListEl);
    }
    const parent = fragment ?? p205L2QueueListEl;

    for (const item of p205L2Queue) {
      const row = createEl(doc, "div", "p205-l2-row");
      row.setAttribute?.("role", "listitem");
      row.setAttribute?.("data-consultation-id", item.consultationId);

      const body = createEl(doc, "div", "p205-l2-row-body");
      const titleRow = createEl(doc, "div", "p205-l2-row-title");
      const displayName = item.patientName || `BN #${item.patientId}`;
      titleRow.appendChild(createEl(doc, "span", "p205-l2-row-name", displayName));
      const statusMeta = getP205L2ItemStatusMeta(item);
      titleRow.appendChild(createEl(doc, "span", statusMeta.cls, statusMeta.text));
      body.appendChild(titleRow);

      const chairLabel =
        item.chairCode && item.chairName
          ? `${item.chairCode} - ${item.chairName}`
          : item.chairName || item.chairCode || "Theo Cài đặt Chủ trì";
      const metaPrefix = item.maHoSo ? `${item.maHoSo} · ` : "";
      body.appendChild(
        createEl(
          doc,
          "div",
          "p205-l2-row-meta",
          `${metaPrefix}BB #${item.consultationId} · Chủ tọa: ${chairLabel}`
        )
      );
      row.appendChild(body);

      const removeBtn = createEl(doc, "button", "p205-l2-remove-btn", "×");
      removeBtn.type = "button";
      removeBtn.disabled = Boolean(isRunning || p205QueueLoading);
      removeBtn.setAttribute?.("aria-label", `Xóa ${displayName} khỏi DS chờ ký Chủ tọa`);
      removeBtn.setAttribute?.("data-consultation-id", item.consultationId);
      row.appendChild(removeBtn);
      parent.appendChild(row);
    }

    if (fragment) {
      commitP205ListContent(fragment);
    }
  }

  function syncP205L2QueueUI({ renderList = true } = {}) {
    if (!hasP205L2QueueUiElements()) {
      return null;
    }
    if (renderList) {
      p205QueueListDirty = true;
    }
    if (!isConsultationTabActive()) {
      p205QueueHeaderDirty = true;
      return null;
    }
    p205QueueHeaderDirty = false;
    const isBusy = p205BatchBusy || p205QueueLoading;
    const display = computeP205L2QueueDisplay({
      queue: p205L2Queue,
      batchState: p205L2BatchState,
      hasAuthToken,
      loading: isBusy,
      batchStateSanitized: true,
    });
    if (p205L2QueueBadgeEl) {
      p205L2QueueBadgeEl.textContent = display.badgeText;
      p205L2QueueBadgeEl.className = `badge ${display.badgeTone}`;
    }
    if (p205L2QueueClearBtn) {
      p205L2QueueClearBtn.hidden = display.count === 0;
      p205L2QueueClearBtn.disabled = !display.canClear || isBusy;
    }
    if (p205L2BatchBtn) {
      p205L2BatchBtn.disabled = !display.canRunBatch;
      p205L2BatchBtn.textContent = display.buttonText;
      setBusyAttr(p205L2BatchBtn, Boolean(p205BatchBusy || p205L2BatchState.running));
    }
    const isLocked = Boolean(display.running || isBusy);
    if (p205QueueListDirty) {
      p205QueueListDirty = false;
      renderP205L2QueueList(isLocked);
    } else {
      syncP205L2QueueRowControls(isLocked);
    }
    return display;
  }

  function findPreopDateKey(offset) {
    return preopDateOptions.find((opt) => opt.offset === offset)?.dateKey;
  }

  function syncPreopUI() {
    if (preopPrepSectionEl) {
      preopPrepSectionEl.hidden = isClinicConsultationRoute();
    }
    const display = computePreopPanelDisplay({
      hasPatient: isInpatientPatientContext(),
      stage: preopPipelineState.stage,
      busy: preopBusy,
      busyAction: preopBusyAction,
      mealOrderedDates: preopPipelineState.mealOrderedDates,
      selectedMealDateKey: findPreopDateKey(preopMealDateOffset) ?? null,
    });

    if (preopStageBadgeEl) {
      preopStageBadgeEl.textContent = display.stageBadgeText;
      preopStageBadgeEl.className = `badge preop-stage-badge ${display.stageBadgeTone}`;
    }

    const effectiveCase =
      preopPipelineState.stage !== PREOP_STAGES.IDLE && preopPipelineState.templateCase
        ? normalizeTemplateCase(preopPipelineState.templateCase)
        : activePreopTemplateCase;
    const isLung = normalizeTemplateCase(effectiveCase) === TEMPLATE_CASES.LUNG;
    if (preopCaseLungBtn) {
      preopCaseLungBtn.setAttribute?.("aria-pressed", isLung ? "true" : "false");
      preopCaseLungBtn.className = isLung
        ? "toggle-btn toggle-btn-active preop-case-lung-btn"
        : "toggle-btn preop-case-lung-btn";
      preopCaseLungBtn.disabled = display.careToggleDisabled;
    }
    if (preopCaseCoBtn) {
      preopCaseCoBtn.setAttribute?.("aria-pressed", isLung ? "false" : "true");
      preopCaseCoBtn.className = isLung
        ? "toggle-btn preop-case-co-btn"
        : "toggle-btn toggle-btn-active preop-case-co-btn";
      preopCaseCoBtn.disabled = display.careToggleDisabled;
    }

    if (preopCareDateSelectEl) {
      preopCareDateSelectEl.disabled = display.careDateDisabled;
    }
    if (preopCareBtn) {
      preopCareBtn.disabled = !display.careEnabled;
      preopCareBtn.textContent = display.careButtonText;
      setBusyAttr(preopCareBtn, Boolean(preopBusy && preopBusyAction === "care"));
    }
    if (preopEnemaBtn) {
      preopEnemaBtn.disabled = !display.enemaEnabled;
      preopEnemaBtn.textContent = display.enemaButtonText;
      setBusyAttr(preopEnemaBtn, Boolean(preopBusy && preopBusyAction === "enema"));
    }
    if (preopMedicineBtn) {
      preopMedicineBtn.disabled = !display.medicineEnabled;
      preopMedicineBtn.textContent = display.medicineButtonText;
      setBusyAttr(preopMedicineBtn, Boolean(preopBusy && preopBusyAction === "medicine"));
    }
    if (preopCementBtn) {
      preopCementBtn.disabled = !display.cementEnabled;
      preopCementBtn.textContent = display.cementButtonText;
      setBusyAttr(preopCementBtn, Boolean(preopBusy && preopBusyAction === "cement"));
    }
    if (preopMealDateSelectEl) {
      preopMealDateSelectEl.disabled = display.mealDateDisabled;
    }
    if (preopMealBtn) {
      preopMealBtn.disabled = !display.mealEnabled;
      preopMealBtn.textContent = display.mealButtonText;
      setBusyAttr(preopMealBtn, Boolean(preopBusy && preopBusyAction === "meal"));
    }
  }

  function setDefaultPreopTemplateCase(
    nextCase,
    { preserveUserSelection = false } = {}
  ) {
    const normalized = normalizeTemplateCase(nextCase);
    if (!(preserveUserSelection && userSelectedPreopCase)) {
      activePreopTemplateCase = normalized;
    }
    syncPreopUI();
  }

  function setAuthErrorBanner(message) {
    const text = typeof message === "string" ? message.trim() : "";
    if (authErrorTextEl) {
      authErrorTextEl.textContent = text;
    }
    if (authErrorBannerEl) {
      authErrorBannerEl.hidden = !text;
    }
  }

  function markAuthDisconnected() {
    hasAuthToken = false;
    currentSigner = null;
    setAuthErrorBanner("Chưa có token — hãy F5 trang HIS");
    syncCoverSheetUI();
    syncMucAUI();
    syncReferralUI();
    syncPatientAddressUI();
    syncConsultationUI();
    syncConsultationExtractUI();
    syncP205L2QueueUI({ renderList: false });
    syncDirectorL2QueueUI({ renderList: false });
    syncPreopUI();
  }

  function renderStatusBox(targetEl, type, message, details = []) {
    if (!targetEl) {
      return;
    }
    if (!message) {
      targetEl.hidden = true;
      clearElement(targetEl);
      return;
    }
    const typeClassMap = {
      info: "status-info",
      success: "status-success",
      warning: "status-warning",
      error: "status-error",
    };
    targetEl.hidden = false;
    clearElement(targetEl);
    const box = createEl(doc, "div", `status-box ${typeClassMap[type] ?? "status-info"}`);
    box.appendChild(createEl(doc, "div", null, String(message)));
    if (Array.isArray(details) && details.length > 0) {
      const ul = createEl(doc, "ul", "status-details");
      for (const detail of details) {
        ul.appendChild(createEl(doc, "li", null, String(detail)));
      }
      box.appendChild(ul);
    }
    targetEl.appendChild(box);
  }

  function renderAutofillStatus(type, message, details = []) {
    renderStatusBox(autofillStatusEl, type, message, details);
  }

  function renderCoverSheetStatus(type, message) {
    renderStatusBox(coverSheetStatusEl, type, message);
  }

  function renderReferralStatus(type, message, details = []) {
    referralStatusMode = message ? normalizeDischargeMode(activeDischargeMode) : null;
    renderStatusBox(referralStatusEl, type, message, details);
  }

  function renderDirectorSignStatus(type, message, details = []) {
    renderStatusBox(directorSignStatusEl, type, message, details);
  }

  function renderConsultationAutofillStatus(type, message, details = []) {
    renderStatusBox(consultAutofillStatusEl, type, message, details);
  }

  function renderConsultationExtractStatus(type, message) {
    renderStatusBox(consultExtractStatusEl, type, message);
  }

  function handleNoConsultationFound(response) {
    consultationExtractServerLoaded = true;
    consultationExtractState = {
      ...consultationExtractState,
      remembered: false,
      checked: true,
      busy: false,
      hasConsultations: false,
      hasUnsignedExtract: false,
      allSigned: false,
      targetConsultation: null,
      error: null,
    };
    syncConsultationExtractUI();
    renderConsultationExtractStatus(
      "warning",
      response?.message || "Bệnh nhân chưa có Biên bản hội chẩn để gán ký (P205)."
    );
  }

  function renderPreopStatus(type, message, details = []) {
    if (!preopStatusEl) {
      return;
    }
    clearElement(preopStatusEl);
    preopStatusEl.textContent = "";
    renderStatusBox(preopStatusEl, type, message, details);
  }

  function renderMucAActionStatus(type, message) {
    renderStatusBox(mucAActionStatusEl, type, message);
  }

  function enqueueMucADraftWrite(task) {
    mucADraftWriteQueue = mucADraftWriteQueue.then(task, task).catch(() => {});
    return mucADraftWriteQueue;
  }

  async function hydrateMucADraft(patientId) {
    if (
      !patientId ||
      isClinicConsultationRoute() ||
      !mucANgoaiKhoaInput ||
      !isExtensionContextValid(runtime) ||
      !storage ||
      typeof storage.get !== "function"
    ) {
      return null;
    }
    const key = String(patientId).trim();
    if (!key || hydratedMucADraftPatientId === key || mucADraftHydratingPatientId === key) {
      return null;
    }
    mucADraftHydratingPatientId = key;
    try {
      const stored = await storage.get([STORAGE_KEYS.MUC_A_DRAFTS]);
      const loadedMap = sanitizeMucADraftMap(stored?.[STORAGE_KEYS.MUC_A_DRAFTS]);
      mucADraftsCache = loadedMap;
      mucADraftsCacheLoaded = true;
      if (cleanedUp || String(activePatientId ?? "").trim() !== key) {
        return null;
      }
      hydratedMucADraftPatientId = key;
      if (mucADraftDirty || String(mucANgoaiKhoaInput.value ?? "") !== "") {
        return null;
      }
      const draft = getMucADraftFromMap(loadedMap, key);
      if (draft) {
        mucADraftNgoaiKhoa = draft.ngoaiKhoa;
        mucADraftReasonOverride = draft.lyDoOverride;
        mucADraftDirty = false;
        mucADraftSaved = true;
        mucANgoaiKhoaInput.value = mucADraftNgoaiKhoa;
        const derivedReason = getResolvedMucAReason();
        if (mucAReasonInput) {
          mucAReasonInput.value = derivedReason;
        }
        syncMucAUI(derivedReason);
      } else {
        const hadDraft = mucADraftNgoaiKhoa !== "" || mucADraftReasonOverride !== null || mucADraftSaved;
        mucADraftNgoaiKhoa = "";
        mucADraftReasonOverride = null;
        mucADraftDirty = false;
        mucADraftSaved = false;
        mucANgoaiKhoaInput.value = "";
        if (mucAReasonInput) {
          mucAReasonInput.value = "";
        }
        if (hadDraft) {
          syncMucAUI();
        }
      }
      return draft;
    } catch {
      return null;
    } finally {
      if (mucADraftHydratingPatientId === key) {
        mucADraftHydratingPatientId = null;
      }
    }
  }

  function computeNextMucADraftsMap(baseMap, key, ngoaiKhoa, reasonOverride, isBlank) {
    return isBlank
      ? removeMucADraftFromMap(baseMap, key)
      : upsertMucADraftMap(
          baseMap,
          key,
          { ngoaiKhoa, lyDoOverride: reasonOverride },
          Date.now(),
          MUC_A_DRAFT_MAX_ENTRIES
        );
  }

  function applyMucADraftSavedState(key, isBlank) {
    if (!cleanedUp && String(activePatientId ?? "").trim() === key && !mucADraftDirty) {
      mucADraftSaved = !isBlank;
      syncMucAUI();
    }
  }

  function isMucADraftUnchanged(baseMap, key, normalizedNgoaiKhoa, normalizedReasonOverride, isBlank) {
    const existing = getMucADraftFromMap(baseMap, key);
    if (isBlank) {
      return existing === null;
    }
    return (
      existing !== null &&
      existing.ngoaiKhoa === normalizedNgoaiKhoa &&
      existing.lyDoOverride === normalizedReasonOverride
    );
  }

  function persistMucADraftSnapshot(patientId, ngoaiKhoa, reasonOverride, { sync = false } = {}) {
    if (
      !patientId ||
      !isExtensionContextValid(runtime) ||
      !storage ||
      typeof storage.set !== "function"
    ) {
      return Promise.resolve();
    }
    const key = String(patientId).trim();
    if (!key) {
      return Promise.resolve();
    }
    const normalizedNgoaiKhoa = typeof ngoaiKhoa === "string" ? ngoaiKhoa : "";
    const normalizedReasonOverride =
      typeof reasonOverride === "string" && reasonOverride.trim() !== ""
        ? reasonOverride
        : null;
    const isBlank =
      normalizedNgoaiKhoa.trim() === "" && normalizedReasonOverride === null;
    const writeSeq = ++mucADraftWriteSeq;
    const commitNextMap = () => {
      const nextMap = computeNextMucADraftsMap(
        mucADraftsCache,
        key,
        normalizedNgoaiKhoa,
        normalizedReasonOverride,
        isBlank
      );
      mucADraftsCache = nextMap;
      mucADraftsCacheLoaded = true;
      return nextMap;
    };

    if (sync) {
      if (
        mucADraftsCacheLoaded &&
        isMucADraftUnchanged(
          mucADraftsCache,
          key,
          normalizedNgoaiKhoa,
          normalizedReasonOverride,
          isBlank
        )
      ) {
        applyMucADraftSavedState(key, isBlank);
        return Promise.resolve();
      }
      try {
        return Promise.resolve(storage.set({ [STORAGE_KEYS.MUC_A_DRAFTS]: commitNextMap() }))
          .then(() => applyMucADraftSavedState(key, isBlank))
          .catch(() => {});
      } catch {
        return Promise.resolve();
      }
    }

    return enqueueMucADraftWrite(async () => {
      if (!mucADraftsCacheLoaded && typeof storage.get === "function") {
        const stored = await storage.get([STORAGE_KEYS.MUC_A_DRAFTS]);
        mucADraftsCache = sanitizeMucADraftMap(stored?.[STORAGE_KEYS.MUC_A_DRAFTS]);
        mucADraftsCacheLoaded = true;
      }
      if (writeSeq !== mucADraftWriteSeq) {
        return;
      }
      if (
        isMucADraftUnchanged(
          mucADraftsCache,
          key,
          normalizedNgoaiKhoa,
          normalizedReasonOverride,
          isBlank
        )
      ) {
        applyMucADraftSavedState(key, isBlank);
        return;
      }
      await storage.set({ [STORAGE_KEYS.MUC_A_DRAFTS]: commitNextMap() });
      applyMucADraftSavedState(key, isBlank);
    });
  }

  function scheduleMucADraftSave() {
    if (mucADraftTimer) {
      clearTimeout(mucADraftTimer);
      mucADraftTimer = null;
    }
    if (!activePatientId || !isExtensionContextValid(runtime) || !storage) {
      return;
    }
    const targetPatientId = String(activePatientId);
    mucADraftTimer = setTimeout(() => {
      mucADraftTimer = null;
      const snapshotNgoaiKhoa = mucADraftNgoaiKhoa;
      const snapshotReasonOverride = mucADraftReasonOverride;
      mucADraftDirty = false;
      void persistMucADraftSnapshot(targetPatientId, snapshotNgoaiKhoa, snapshotReasonOverride);
    }, MUC_A_DRAFT_DEBOUNCE_MS);
  }

  function flushMucADraftSave() {
    if (mucADraftTimer) {
      clearTimeout(mucADraftTimer);
      mucADraftTimer = null;
    }
    if (!mucADraftDirty || !activePatientId) {
      return Promise.resolve();
    }
    const targetPatientId = String(activePatientId);
    const snapshotNgoaiKhoa = mucADraftNgoaiKhoa;
    const snapshotReasonOverride = mucADraftReasonOverride;
    mucADraftDirty = false;
    return persistMucADraftSnapshot(
      targetPatientId,
      snapshotNgoaiKhoa,
      snapshotReasonOverride,
      { sync: true }
    );
  }

  function clearMucADraftState({ persist = true } = {}) {
    if (mucADraftTimer) {
      clearTimeout(mucADraftTimer);
      mucADraftTimer = null;
    }
    mucADraftNgoaiKhoa = "";
    mucADraftReasonOverride = null;
    mucADraftDirty = false;
    mucADraftSaved = false;
    if (mucANgoaiKhoaInput) {
      mucANgoaiKhoaInput.value = "";
    }
    if (mucAReasonInput) {
      mucAReasonInput.value = "";
    }
    syncMucAUI();
    if (persist && activePatientId) {
      if (!mucADraftsCacheLoaded || Boolean(getMucADraftFromMap(mucADraftsCache, activePatientId))) {
        void persistMucADraftSnapshot(activePatientId, "", null);
      }
    }
  }

  function renderSettingsSaveFeedback(ok, message) {
    if (!settingsSaveStatusEl) {
      return;
    }
    if (!message) {
      settingsSaveStatusEl.hidden = true;
      settingsSaveStatusEl.textContent = "";
      return;
    }
    settingsSaveStatusEl.hidden = false;
    settingsSaveStatusEl.className = ok ? "status-box status-success" : "status-box status-error";
    settingsSaveStatusEl.textContent = String(message);
  }

  const makePickerConfig = (key, codeKey, nameKey, slug, emptyLabel = "") => ({
    key,
    codeKey,
    nameKey,
    defaultCode: DEFAULT_DISCHARGE_SETTINGS[codeKey],
    defaultName: DEFAULT_DISCHARGE_SETTINGS[nameKey],
    ...(emptyLabel ? { emptyLabel } : {}),
    currentEl: $(`setting-${slug}-current`),
    searchInput: $(`${slug}-search-input`),
    selectEl: $(`${slug}-select`),
    codeInput: $(`${slug}-code-input`),
    nameInput: $(`${slug}-name-input`),
  });

  const pickerConfigs = [
    makePickerConfig("departmentHead", "departmentHeadCode", "departmentHeadName", "dept-head"),
    makePickerConfig("hospitalDirector", "hospitalDirectorCode", "hospitalDirectorName", "director"),
    makePickerConfig("chair", "consultationChairCode", "consultationChairName", "chair"),
    makePickerConfig("surgeon", "consultationSurgeonCode", "consultationSurgeonName", "surgeon"),
    makePickerConfig(
      "secretary",
      "consultationSecretaryCode",
      "consultationSecretaryName",
      "secretary",
      "Theo tài khoản đăng nhập"
    ),
  ];

  function rebuildStaffByCodeMap(catalog) {
    const nextMap = new Map();
    for (const item of catalog) {
      const ma = String(item?.ma ?? "").trim();
      if (ma && !nextMap.has(ma)) {
        nextMap.set(ma, item);
      }
    }
    staffByCodeMap = nextMap;
  }

  function isSettingsHidden() {
    return Boolean(settingsSection?.hidden);
  }

  function collectSettingsFromForm() {
    return {
      templateCase: savedSettings.templateCase,
      dischargeMode: savedSettings.dischargeMode,
      ...staffPickers.departmentHead.getValues(),
      ...staffPickers.hospitalDirector.getValues(),
      ...staffPickers.chair.getValues(),
      ...staffPickers.surgeon.getValues(),
      ...staffPickers.secretary.getValues(),
    };
  }

  function syncSettingsDirtyUI() {
    if (!settingsSaveBtn) {
      return;
    }
    const hasUnsavedSettings = !areSettingsEqual(collectSettingsFromForm(), savedSettings);
    settingsSaveBtn.className = hasUnsavedSettings ? "btn btn-primary is-dirty" : "btn btn-primary";
    settingsSaveBtn.textContent = hasUnsavedSettings ? "Lưu cài đặt •" : "Lưu cài đặt";
  }

  const staffPickers = {};
  for (const cfg of pickerConfigs) {
    staffPickers[cfg.key] = createStaffPickerController(cfg, {
      doc,
      getStaffCatalog: () => staffCatalog,
      getStaffByCode: (code) => staffByCodeMap.get(code) ?? null,
      searchDebounceMs,
      maxUnfilteredOptions,
      onChange: () => {
        renderSettingsSaveFeedback(true, "");
        syncSettingsDirtyUI();
      },
    });
  }

  function renderAllStaffPickerOptions() {
    for (const picker of Object.values(staffPickers)) {
      picker.renderOptions();
    }
  }

  function syncSettingsUI(settings, { deferSectionSync = false, forceSyncPickers = false } = {}) {
    if (!forceSyncPickers && hasSyncedSettingsOnce && areSettingsEqual(savedSettings, settings)) {
      return;
    }
    const hadPrev = hasSyncedSettingsOnce;
    const prevSettings = savedSettings;
    hasSyncedSettingsOnce = true;

    const prevMode = activeDischargeMode;
    savedSettings = settings;
    activeTemplateCase = settings.templateCase;
    activeDischargeMode = settings.dischargeMode;
    setToggleGroupState(caseLungBtn, caseCoBtn, activeTemplateCase);
    setDefaultPreopTemplateCase(settings.templateCase, { preserveUserSelection: true });
    setToggleGroupState(settingCaseLungBtn, settingCaseCoBtn, settings.templateCase);
    setModeToggleState(modeRaVienBtn, modeChuyenTuyenBtn, activeDischargeMode);
    setModeToggleState(settingModeRaVienBtn, settingModeChuyenTuyenBtn, settings.dischargeMode);
    if (prevMode !== activeDischargeMode && referralStatusMode !== activeDischargeMode) {
      renderReferralStatus(null, "");
    }
    if (!deferSectionSync) {
      syncCoverSheetUI();
      syncReferralUI();
    }

    const deferRender = isSettingsHidden();
    let anyPickerUpdated = false;
    for (const cfg of pickerConfigs) {
      if (
        forceSyncPickers ||
        !hadPrev ||
        prevSettings[cfg.codeKey] !== settings[cfg.codeKey] ||
        prevSettings[cfg.nameKey] !== settings[cfg.nameKey]
      ) {
        staffPickers[cfg.key]?.syncFromSettings(settings, { deferRender });
        anyPickerUpdated = true;
      }
    }
    if (deferRender && anyPickerUpdated) {
      settingsPickersDirty = true;
    }
    syncSettingsDirtyUI();
  }

  function setSettingsOpen(open) {
    if (!settingsSection || !mainViewEl) {
      return;
    }
    settingsSection.hidden = !open;
    mainViewEl.hidden = open;
    settingsToggleBtn?.setAttribute?.("aria-pressed", open ? "true" : "false");
    if (open) {
      if (settingsPickersDirty) {
        settingsPickersDirty = false;
        renderAllStaffPickerOptions();
      }
      syncSettingsDirtyUI();
    }
  }

  async function persistSettingsPatch(patch, immediate = false, { forceSyncPickers = false } = {}) {
    const runSave = async () => {
      const res = await updateDischargeSettings(patch, { storage, runtime });
      if (res.ok) {
        syncSettingsUI(res.settings, { forceSyncPickers });
        syncSettingsDirtyUI();
        renderSettingsSaveFeedback(true, "Đã lưu cài đặt.");
      } else {
        renderSettingsSaveFeedback(false, res.message || "Không thể lưu cài đặt.");
      }
      return res;
    };

    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (immediate) {
      return runSave();
    }
    return new Promise((resolve) => {
      saveTimer = setTimeout(() => {
        saveTimer = null;
        runSave().then(resolve);
      }, SAVE_DEBOUNCE_MS);
    });
  }

  async function loadStaffDirectory({ forceRefresh = false } = {}) {
    if (!staffStatusEl && !pickerConfigs.some((cfg) => cfg.selectEl)) {
      return;
    }
    if (!runtime?.sendMessage) {
      if (staffStatusEl) {
        staffStatusEl.textContent = "Không thể kết nối Service Worker.";
      }
      return;
    }
    if (staffStatusEl) {
      staffStatusEl.textContent = "Đang tải danh sách bác sĩ từ HIS...";
    }
    try {
      const res = await sendRuntimeRpc(
        MESSAGE_TYPES.GET_STAFF_DIRECTORY,
        forceRefresh ? { forceRefresh: true } : {}
      );
      if (res?.ok && Array.isArray(res.data)) {
        staffCatalog = prepareStaffCatalog(res.data);
        staffCatalogLoaded = true;
        rebuildStaffByCodeMap(staffCatalog);
        if (isSettingsHidden()) {
          settingsPickersDirty = true;
        } else {
          settingsPickersDirty = false;
          renderAllStaffPickerOptions();
        }
        if (staffStatusEl) {
          staffStatusEl.textContent = `Đã tải ${staffCatalog.length} nhân viên từ HIS.`;
        }
      } else {
        if (isAuthFailureCode(res?.code)) {
          markAuthDisconnected();
        }
        if (staffStatusEl) {
          if (res?.code === "UNAUTHORIZED") {
            staffStatusEl.textContent =
              "Phiên đăng nhập đã hết hạn — hãy F5 trang HIS hoặc nhập mã nhân viên thủ công.";
          } else if (res?.code === "NO_TOKEN") {
            staffStatusEl.textContent = "Chưa kết nối HIS — có thể nhập mã nhân viên thủ công.";
          } else {
            staffStatusEl.textContent = res?.message || "Không tải được danh sách nhân viên.";
          }
        }
        if (isSettingsHidden()) {
          settingsPickersDirty = true;
        } else {
          settingsPickersDirty = false;
          renderAllStaffPickerOptions();
        }
      }
    } catch {
      if (staffStatusEl) {
        staffStatusEl.textContent = "Không tải được danh sách nhân viên — dùng nhập thủ công.";
      }
      if (isSettingsHidden()) {
        settingsPickersDirty = true;
      } else {
        settingsPickersDirty = false;
        renderAllStaffPickerOptions();
      }
    }
  }

  async function fetchSurgeryDataForAutofill() {
    if (!activePatientId || !runtime?.sendMessage) {
      return {
        ok: false,
        code: "NO_ACTIVE_PATIENT",
        message: "Không thể lấy dữ liệu phẫu thuật để điền thông tin ra viện.",
      };
    }

    try {
      const response = await sendRuntimeRpc(MESSAGE_TYPES.GET_LATEST_SURGERY, {
        nbDotDieuTriId: activePatientId,
      });
      if (response?.ok && response.data) {
        currentSurgeryData = normalizeDiagnosis(response.data.chanDoan) ? response.data : null;
        return { ok: true, data: response.data };
      }

      currentSurgeryData = null;
      if (response?.code === "NO_CONSULTATION_FOUND") {
        handleNoConsultationFound(response);
        return;
      }

      if (isAuthFailureCode(response?.code)) {
        markAuthDisconnected();
      }
      return {
        ok: false,
        code: response?.code || "FETCH_ERROR",
        message: appendReconnectGuidance(
          response?.message || "Không thể tải phiếu phẫu thuật.",
          response?.code
        ),
      };
    } catch (error) {
      currentSurgeryData = null;
      return {
        ok: false,
        code: "RUNTIME_ERROR",
        message: formatRuntimeError(error, "Lỗi giao tiếp với Service Worker."),
      };
    }
  }

  async function checkConsultationStatus() {
    if ((!activePatientId && !activeConsultationId) || !runtime?.sendMessage) {
      return null;
    }
    consultationLazyLoaded = true;
    const reqSeq = ++consultationStatusSeq;
    consultationExtractState = {
      ...consultationExtractState,
      loading: true,
      error: null,
    };
    syncConsultationExtractUI();

    try {
      const res = await sendRuntimeRpc(MESSAGE_TYPES.GET_CONSULTATION_STATUS, {
        ...(activePatientId ? { nbDotDieuTriId: activePatientId } : {}),
        ...(activeConsultationId ? { consultationId: activeConsultationId } : {}),
      });
      if (reqSeq !== consultationStatusSeq) {
        return null;
      }
      if (res?.ok && res.data) {
        consultationExtractServerLoaded = true;
        consultationExtractState = {
          ...consultationExtractState,
          remembered: false,
          checked: true,
          loading: false,
          error: null,
          hasConsultations: Boolean(res.data.hasConsultations),
          hasUnsignedExtract: Boolean(res.data.hasUnsignedExtract),
          allSigned: Boolean(res.data.allSigned),
          targetConsultation: res.data.targetConsultation ?? null,
          latestConsultation: res.data.latestConsultation ?? null,
          signerName: res.data.latestConsultation?.signerName ?? null,
          level1DigitallySigned: Boolean(res.data.latestConsultation?.level1DigitallySigned),
          level2Signed: Boolean(res.data.latestConsultation?.level2Signed),
          level2SignerName: res.data.latestConsultation?.level2SignerName ?? null,
        };
        if (res.data.currentSigner) {
          currentSigner = res.data.currentSigner;
        }
        syncConsultationExtractUI();
        return res;
      }

      if (isAuthFailureCode(res?.code)) {
        markAuthDisconnected();
      }
      const errMessage = appendReconnectGuidance(
        res?.message || "Không thể kiểm tra trạng thái Biên bản hội chẩn.",
        res?.code
      );
      consultationExtractState = {
        ...consultationExtractState,
        checked: true,
        loading: false,
        error: errMessage,
      };
      syncConsultationExtractUI();
      renderConsultationExtractStatus("error", errMessage);
      return res;
    } catch (error) {
      if (reqSeq !== consultationStatusSeq) {
        return null;
      }
      const errMessage = error?.message || "Không thể kiểm tra trạng thái Biên bản hội chẩn.";
      consultationExtractState = {
        ...consultationExtractState,
        checked: true,
        loading: false,
        error: errMessage,
      };
      syncConsultationExtractUI();
      renderConsultationExtractStatus("error", errMessage);
      return null;
    }
  }

  async function ensureActivePatientId() {
    if (activePatientId) {
      return { ok: true, patientId: String(activePatientId) };
    }
    if (!activeConsultationId || !runtime?.sendMessage) {
      return {
        ok: false,
        code: "NO_ACTIVE_PATIENT",
        message: "Không tìm thấy mã bệnh nhân đang mở trên HIS.",
      };
    }
    if (activePatientResolvePromise) {
      return activePatientResolvePromise;
    }

    activePatientResolvePromise = (async () => {
      try {
        const resolvedRes = await sendRuntimeRpc(MESSAGE_TYPES.RESOLVE_CONSULTATION_PATIENT, {
          consultationId: activeConsultationId,
        });
        if (resolvedRes?.ok && resolvedRes.data?.patientId) {
          activePatientId = String(resolvedRes.data.patientId);
          if (autofillBtn) {
            autofillBtn.disabled = !isInpatientPatientContext();
          }
          syncCoverSheetUI();
          syncMucAUI();
          syncPatientAddressUI();
          syncReferralUI();
          syncDirectorL2QueueUI({ renderList: true });
          syncConsultationUI();
          syncPreopUI();
          if (isConsultationTabActive()) {
            void hydrateMucADraft(activePatientId);
            if (p205SignedCacheLoaded && !consultationExtractServerLoaded) {
              applyRememberedP205SignedStatus();
            }
          }
          return { ok: true, patientId: activePatientId };
        }
        if (isAuthFailureCode(resolvedRes?.code)) {
          markAuthDisconnected();
        }
        return {
          ok: false,
          code: resolvedRes?.code || "RESOLVE_ERROR",
          message: appendReconnectGuidance(
            resolvedRes?.message || "Không thể xác định mã bệnh nhân từ Biên bản hội chẩn.",
            resolvedRes?.code
          ),
        };
      } catch (error) {
        return {
          ok: false,
          code: "RESOLVE_ERROR",
          message:
            error?.message || "Không thể xác định mã bệnh nhân từ Biên bản hội chẩn.",
        };
      } finally {
        activePatientResolvePromise = null;
      }
    })();

    return activePatientResolvePromise;
  }

  async function hydratePreopState({ force = false } = {}) {
    if (
      isClinicConsultationRoute() ||
      (!activePatientId && !activeConsultationId) ||
      !runtime?.sendMessage
    ) {
      return null;
    }
    if (!force && preopLazyLoaded && activePatientId) {
      return { ok: true, pipelineState: preopPipelineState };
    }
    if (!force && preopHydratePromise) {
      return preopHydratePromise;
    }

    preopLazyLoaded = true;
    const task = (async () => {
      const resolved = await ensureActivePatientId();
      if (!resolved.ok) {
        preopLazyLoaded = false;
        return resolved;
      }

      const reqSeq = ++preopActionSeq;
      try {
        const res = await sendRuntimeRpc(MESSAGE_TYPES.GET_PREOP_PIPELINE_STATE, {
          nbDotDieuTriId: resolved.patientId,
        });
        if (reqSeq !== preopActionSeq) {
          return null;
        }
        if (res?.pipelineState) {
          preopPipelineState = sanitizePreopSessionState(res.pipelineState);
          syncPreopUI();
        }
        if (!res?.ok) {
          if (isAuthFailureCode(res?.code)) {
            markAuthDisconnected();
          } else if (force && res?.message) {
            renderPreopStatus("error", appendReconnectGuidance(res.message, res.code));
          }
        }
        return res;
      } catch (error) {
        if (reqSeq !== preopActionSeq) {
          return null;
        }
        if (force) {
          renderPreopStatus(
            "error",
            error?.message || "Không thể tải trạng thái chuẩn bị mổ."
          );
        }
        return null;
      } finally {
        if (preopHydratePromise === task) {
          preopHydratePromise = null;
        }
      }
    })();

    if (!force) {
      preopHydratePromise = task;
    }
    return task;
  }

  async function runPreopAction(actionKey, messageType, busyLabel, payloadExtra = {}) {
    if (
      isClinicConsultationRoute() ||
      (!activePatientId && !activeConsultationId) ||
      preopBusy ||
      !runtime?.sendMessage
    ) {
      return null;
    }

    const reqSeq = ++preopActionSeq;
    preopBusy = true;
    preopBusyAction = actionKey;
    syncPreopUI();
    renderPreopStatus("info", busyLabel);

    try {
      const resolved = await ensureActivePatientId();
      if (reqSeq !== preopActionSeq) {
        return null;
      }
      if (!resolved.ok) {
        renderPreopStatus("error", resolved.message);
        return resolved;
      }

      const response = await sendRuntimeRpc(messageType, {
        nbDotDieuTriId: resolved.patientId,
        ...payloadExtra,
      });
      if (reqSeq !== preopActionSeq) {
        return null;
      }
      if (response?.pipelineState) {
        preopPipelineState = sanitizePreopSessionState(response.pipelineState);
        preopLazyLoaded = true;
        syncPreopUI();
      }
      if (!response?.ok && isAuthFailureCode(response?.code)) {
        markAuthDisconnected();
      }
      const outcome = formatPreopActionOutcome(actionKey, response, appendReconnectGuidance);
      renderPreopStatus(outcome.type, outcome.message, outcome.details);
      return response;
    } catch (error) {
      if (reqSeq !== preopActionSeq) {
        return null;
      }
      renderPreopStatus("error", formatRuntimeError(error, "Lỗi giao tiếp với Service Worker."));
      return null;
    } finally {
      if (reqSeq === preopActionSeq) {
        preopBusy = false;
        preopBusyAction = null;
        syncPreopUI();
      }
    }
  }

  async function checkMucAStatus() {
    if (
      isClinicConsultationRoute() ||
      (!activePatientId && !activeConsultationId) ||
      !runtime?.sendMessage
    ) {
      return null;
    }
    const reqSeq = ++mucACheckSeq;
    mucALoading = true;
    mucAError = null;
    syncMucAUI();

    try {
      let targetPatientId = activePatientId;
      if (!targetPatientId && activeConsultationId) {
        const resolvedRes = await ensureActivePatientId();
        if (reqSeq !== mucACheckSeq) {
          return null;
        }
        if (resolvedRes?.ok && resolvedRes.patientId) {
          targetPatientId = String(resolvedRes.patientId);
        } else {
          mucALoading = false;
          mucAChecked = true;
          mucAError = resolvedRes?.message || "Không thể xác định mã bệnh nhân từ Biên bản hội chẩn.";
          syncMucAUI();
          return resolvedRes;
        }
      }

      const res = await sendRuntimeRpc(MESSAGE_TYPES.GET_COVER_SHEET_STATUS, {
        nbDotDieuTriId: targetPatientId,
      });
      if (reqSeq !== mucACheckSeq) {
        return null;
      }

      if (res?.ok && res.data) {
        applyCoverSheetPayload(res.data, { checked: true, partial: false });
        return res;
      }

      if (isAuthFailureCode(res?.code)) {
        markAuthDisconnected();
      }
      mucALoading = false;
      mucAChecked = true;
      mucAError = appendReconnectGuidance(
        res?.message || "Không thể kiểm tra trạng thái Mục A [HC].",
        res?.code
      );
      syncMucAUI();
      return res;
    } catch (error) {
      if (reqSeq !== mucACheckSeq) {
        return null;
      }
      mucALoading = false;
      mucAChecked = true;
      mucAError = formatRuntimeError(error, "Không thể kiểm tra trạng thái Mục A [HC].");
      syncMucAUI();
      return null;
    }
  }

  caseLungBtn?.addEventListener("click", () => {
    activeTemplateCase = TEMPLATE_CASES.LUNG;
    setToggleGroupState(caseLungBtn, caseCoBtn, activeTemplateCase);
  });

  caseCoBtn?.addEventListener("click", () => {
    activeTemplateCase = TEMPLATE_CASES.CO;
    setToggleGroupState(caseLungBtn, caseCoBtn, activeTemplateCase);
  });

  function switchPopupDischargeMode(nextMode) {
    const normalized = normalizeDischargeMode(nextMode);
    if (normalized !== activeDischargeMode && referralStatusMode !== normalized) {
      renderReferralStatus(null, "");
    }
    activeDischargeMode = normalized;
    setModeToggleState(modeRaVienBtn, modeChuyenTuyenBtn, activeDischargeMode);
    syncReferralUI();
    if (
      normalized === DISCHARGE_MODES.CHUYEN_TUYEN &&
      referralState.checked &&
      !chuyenVienHydrated &&
      !chuyenVienHydrating &&
      activePatientId &&
      hasAuthToken
    ) {
      chuyenVienHydrating = true;
      void hydrateReferralStatus().finally(() => {
        chuyenVienHydrating = false;
      });
    }
  }

  modeRaVienBtn?.addEventListener("click", () => {
    switchPopupDischargeMode(DISCHARGE_MODES.RA_VIEN);
  });

  modeChuyenTuyenBtn?.addEventListener("click", () => {
    switchPopupDischargeMode(DISCHARGE_MODES.CHUYEN_TUYEN);
  });

  copyAddressBtn?.addEventListener("click", () => {
    const promptText = buildPatientAddressLookupPrompt(patientAddress);
    if (!promptText || !activePatientId) {
      return;
    }
    Promise.resolve(copyTextToClipboard(promptText, { doc, nav, win }))
      .then((ok) => {
        if (!ok || !copyAddressBtn) {
          return;
        }
        if (copyAddressTimer) {
          clearTimeout(copyAddressTimer);
          copyAddressTimer = null;
        }
        copyAddressBtn.textContent = ADDRESS_COPY_FEEDBACK_LABEL;
        copyAddressBtn.className = "address-copy-btn is-copied";
        if (copyAddressLiveEl) {
          copyAddressLiveEl.textContent = "Đã copy prompt tra cứu địa chỉ bệnh nhân";
        }
        copyAddressTimer = setTimeout(() => {
          copyAddressTimer = null;
          copyAddressBtn.textContent = ADDRESS_COPY_BUTTON_LABEL;
          copyAddressBtn.className = "address-copy-btn";
          if (copyAddressLiveEl) {
            copyAddressLiveEl.textContent = "";
          }
        }, COPY_FEEDBACK_MS);
      })
      .catch(() => { });
  });

  autofillBtn?.addEventListener("click", async () => {
    if (!isInpatientPatientContext() || isAutofilling) {
      return;
    }

    isAutofilling = true;
    autofillBtn.disabled = true;
    setBusyAttr(autofillBtn, true);
    renderAutofillStatus("info", "Đang chuẩn bị dữ liệu ra viện...");

    try {
      let data = normalizeDiagnosis(currentSurgeryData?.chanDoan) ? currentSurgeryData : null;
      if (!data) {
        const fetchRes = await fetchSurgeryDataForAutofill();
        if (!fetchRes.ok) {
          renderAutofillStatus(
            "error",
            fetchRes.message || "Không thể lấy dữ liệu phẫu thuật để điền thông tin ra viện."
          );
          return;
        }
        data = fetchRes.data;
      }
      if (!normalizeDiagnosis(data?.chanDoan)) {
        currentSurgeryData = null;
        renderAutofillStatus(
          "error",
          "Thiếu Chẩn đoán sau phẫu thuật (phiếu phẫu thuật chưa có XML chữ ký). Không thể điền thông tin ra viện."
        );
        return;
      }
      if (activeTabId == null) {
        renderAutofillStatus("error", "Không xác định được tab HIS đang mở.");
        return;
      }

      const response = await sendMessageToTab(tabs, runtime, activeTabId, {
        type: MESSAGE_TYPES.AUTOFILL_DISCHARGE,
        nbDotDieuTriId: activePatientId,
        templateCase: activeTemplateCase,
        dischargeMode: activeDischargeMode,
        surgeryData: data,
        source: "popup",
      });

      if (response.status === "awaiting_confirmation") {
        renderAutofillStatus("warning", response.message);
        return;
      }
      if (!response.ok) {
        renderAutofillStatus("error", response.message || "Không thể điền thông tin ra viện.");
        return;
      }
      if (response.warningCount > 0) {
        const details = (response.warnings ?? []).map((w) => w?.message || String(w?.label || ""));
        renderAutofillStatus("warning", response.message, details);
        return;
      }
      renderAutofillStatus("success", response.message || "Đã điền thông tin ra viện.");
    } finally {
      isAutofilling = false;
      autofillBtn.disabled = !isInpatientPatientContext();
      setBusyAttr(autofillBtn, false);
    }
  });

  async function runAutoFillAndSignMucA() {
    if (!isInpatientPatientContext() || mucABusy || !runtime?.sendMessage) {
      return;
    }
    if (!getMucADisplayState().canSubmit) {
      return;
    }

    const reqSeq = ++mucAActionSeq;
    const targetPatientId = String(activePatientId);
    const ngoaiKhoa = mucADraftNgoaiKhoa;
    const reasonOverride = mucADraftReasonOverride;

    mucABusy = true;
    mucAPhase = MUC_A_PHASES.SAVING;
    renderMucAActionStatus("info", "Đang tự động điền và gán ký Mục A [HC] (P123)...");
    syncMucAUI();

    try {
      const res = await sendRuntimeRpc(MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A, {
        nbDotDieuTriId: targetPatientId,
        ngoaiKhoa,
        reasonOverride,
      });
      if (reqSeq !== mucAActionSeq || cleanedUp) {
        return;
      }

      if (res?.ok) {
        if (res.data?.mucA) {
          coverSheetMucAData = res.data.mucA;
        }
        mucAChecked = true;
        mucAError = null;
        clearMucADraftState({ persist: true });
        const vitalsSuffix = res.data?.vitalsSummary ? ` (${res.data.vitalsSummary})` : "";
        renderMucAActionStatus(
          "success",
          res.message || `✓ Đã lưu & gán ký P123${vitalsSuffix}`
        );
        return;
      }

      if (res?.partial) {
        if (res.data?.mucA) {
          coverSheetMucAData = res.data.mucA;
        }
        mucAChecked = true;
        mucAError = null;
        renderMucAActionStatus(
          "warning",
          res.message || "Đã lưu nội dung Mục A [HC], nhưng gán ký thất bại. Vui lòng thử lại."
        );
        return;
      }

      if (isAuthFailureCode(res?.code)) {
        markAuthDisconnected();
        renderMucAActionStatus(
          "error",
          appendReconnectGuidance(
            res?.message || "Phiên đăng nhập đã hết hạn. Vui lòng F5 tải lại trang HIS.",
            res?.code
          )
        );
        return;
      }

      if (res?.code === "ALREADY_SIGNED") {
        coverSheetMucAData = res.data?.mucA ?? {
          ...(coverSheetMucAData || {}),
          exists: true,
          signed: true,
        };
        mucAChecked = true;
        mucAError = null;
        renderMucAActionStatus(
          "info",
          res?.message || "Mục A [HC] (P123) đã được ký — không cho phép ghi đè."
        );
        return;
      }

      renderMucAActionStatus(
        "error",
        appendReconnectGuidance(
          res?.message || "Không thể tự động điền và gán ký Mục A [HC].",
          res?.code
        )
      );
    } catch (error) {
      if (reqSeq !== mucAActionSeq || cleanedUp) {
        return;
      }
      renderMucAActionStatus(
        "error",
        formatRuntimeError(error, "Không thể tự động điền và gán ký Mục A [HC].")
      );
    } finally {
      if (reqSeq === mucAActionSeq) {
        mucABusy = false;
        mucAPhase = null;
        syncMucAUI();
      }
    }
  }

  mucACheckBtn?.addEventListener("click", () => {
    if (
      isClinicConsultationRoute() ||
      (!activePatientId && !activeConsultationId) ||
      mucALoading ||
      mucABusy
    ) {
      return;
    }
    checkMucAStatus();
  });

  mucANgoaiKhoaInput?.addEventListener("input", () => {
    const val = String(mucANgoaiKhoaInput.value ?? "");
    mucADraftNgoaiKhoa = val;
    let resolvedReason;
    if (val.trim() === "") {
      mucADraftReasonOverride = null;
      resolvedReason = "";
      if (mucAReasonInput) {
        mucAReasonInput.value = "";
      }
    } else if (mucADraftReasonOverride === null) {
      resolvedReason = extractReasonFromNgoaiKhoa(val);
      if (mucAReasonInput) {
        mucAReasonInput.value = resolvedReason;
      }
    } else {
      resolvedReason = mucADraftReasonOverride;
    }
    mucADraftDirty = true;
    scheduleMucADraftSave();
    syncMucAUI(resolvedReason);
  });

  const handleMucASubmitShortcut = (event) => {
    if (event?.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault?.();
      void runAutoFillAndSignMucA();
    }
  };

  mucANgoaiKhoaInput?.addEventListener("keydown", handleMucASubmitShortcut);

  mucAReasonInput?.addEventListener("input", () => {
    mucADraftReasonOverride = String(mucAReasonInput.value ?? "");
    mucADraftDirty = true;
    scheduleMucADraftSave();
    syncMucAUI(mucADraftReasonOverride);
  });

  const revertMucAReasonOverride = () => {
    if (mucADraftReasonOverride === null) {
      return false;
    }
    mucADraftReasonOverride = null;
    const derivedReason = extractReasonFromNgoaiKhoa(mucADraftNgoaiKhoa);
    if (mucAReasonInput) {
      mucAReasonInput.value = derivedReason;
    }
    mucADraftDirty = true;
    scheduleMucADraftSave();
    syncMucAUI(derivedReason);
    return true;
  };

  mucAReasonInput?.addEventListener("keydown", (event) => {
    if (event?.key === "Escape") {
      event.preventDefault?.();
      revertMucAReasonOverride();
      return;
    }
    handleMucASubmitShortcut(event);
  });

  mucAReasonResetBtn?.addEventListener("click", () => {
    revertMucAReasonOverride();
  });

  mucAClearBtn?.addEventListener("click", () => {
    clearMucADraftState({ persist: true });
  });

  mucARunBtn?.addEventListener("click", () => {
    void runAutoFillAndSignMucA();
  });

  mucAOpenBtn?.addEventListener("click", () => {
    if (!isInpatientPatientContext() || !tabs?.create) {
      return;
    }
    const targetUrl =
      coverSheetMucAData?.editorUrl ||
      buildMucAEditorUrl(activePatientId, null, activeWebOrigin || capturedWebOrigin || HIS_WEB_ORIGIN);
    Promise.resolve(tabs.create({ url: targetUrl })).catch(() => { });
  });

  coverSheetSignBtn?.addEventListener("click", async () => {
    const currentDisplay = getCoverSheetDisplayState();
    if (
      !isInpatientPatientContext() ||
      isCoverSheetBusy ||
      currentDisplay.allSigned ||
      !runtime?.sendMessage
    ) {
      return;
    }

    const reqSeq = ++coverSheetActionSeq;
    isCoverSheetBusy = true;
    syncCoverSheetUI();
    renderCoverSheetStatus("info", "Đang gán ký P478 & Mục B (P116)...");

    try {
      const response = await sendRuntimeRpc(MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER, {
        nbDotDieuTriId: activePatientId,
        settings: { ...savedSettings },
      });

      if (reqSeq !== coverSheetActionSeq) {
        return;
      }

      if (response?.ok) {
        const data = response.data ?? {};
        applyCoverSheetPayload(
          {
            ...data,
            signed: data.coverSheet?.signed ?? data.signed ?? true,
            allSigned: data.allSigned ?? true,
          },
          { checked: true, partial: false }
        );
        if (response.status === "already_signed") {
          renderCoverSheetStatus(
            "info",
            response.message || "Tờ bìa BA (P478) và Mục B (P116) đã được gán ký trước đó."
          );
        } else {
          renderCoverSheetStatus(
            "success",
            response.message || "Đã gán ký Tờ bìa BA (P478) + Mục B (P116) thành công."
          );
        }
        return;
      }

      if (response?.partial) {
        applyCoverSheetPayload(response.data ?? {}, { checked: true, partial: true });
        const l2Err = response.data?.level2Error;
        const defaultPartialMsg = l2Err
          ? `Tờ bìa BA (P478) Cấp 1 & Mục B đã xử lý, Cấp 2 chưa hoàn tất: ${l2Err.message || "Vui lòng kiểm tra Thủ trưởng đơn vị và bấm lại để tiếp tục."}`
          : "Tờ bìa BA (P478) đã xử lý, Mục B (P116) gặp lỗi.";
        const partialErr = appendReconnectGuidance(
          response?.message || defaultPartialMsg,
          response?.code
        );
        renderCoverSheetStatus("warning", partialErr);
        return;
      }

      if (response?.code === "NO_CONSULTATION_FOUND") {
        handleNoConsultationFound(response);
        return;
      }

      if (isAuthFailureCode(response?.code)) {
        markAuthDisconnected();
      }
      const errMessage = appendReconnectGuidance(
        response?.message || "Không thể gán ký Tờ bìa bệnh án.",
        response?.code
      );
      renderCoverSheetStatus("error", errMessage);
    } catch (error) {
      if (reqSeq !== coverSheetActionSeq) {
        return;
      }
      renderCoverSheetStatus("error", formatRuntimeError(error, "Lỗi giao tiếp với Service Worker."));
    } finally {
      if (reqSeq === coverSheetActionSeq) {
        isCoverSheetBusy = false;
        syncCoverSheetUI();
      }
    }
  });

  async function triggerFourFormSign(targetMode) {
    const mode = normalizeDischargeMode(targetMode);
    const isRaVien = mode === DISCHARGE_MODES.RA_VIEN;
    const currentDisplay = getFourFormsDisplayState({ dischargeMode: mode });
    if (
      !isInpatientPatientContext() ||
      referralState.busy ||
      currentDisplay.allFourSigned ||
      !runtime?.sendMessage
    ) {
      return;
    }

    const reqSeq = ++referralActionSeq;
    referralState = {
      ...referralState,
      busy: true,
      failedForm: null,
    };
    syncReferralUI();
    renderReferralStatus(
      "info",
      isRaVien
        ? "Đang gán kí 4 tờ ra viện (P036, P060, P1324, P025)..."
        : "Đang gán kí 4 tờ chuyển tuyến (P036, P060, P1324, P054)..."
    );

    const rpcType = isRaVien
      ? MESSAGE_TYPES.SIGN_DISCHARGE_FOUR_FORMS
      : MESSAGE_TYPES.SIGN_REFERRAL_FOUR_FORMS;

    try {
      const response = await sendRuntimeRpc(rpcType, {
        nbDotDieuTriId: activePatientId,
        ...(referralState.patientName ? { patientName: referralState.patientName } : {}),
        ...(referralState.maHoSo ? { maHoSo: referralState.maHoSo } : {}),
      });

      if (reqSeq !== referralActionSeq) {
        return;
      }

      if (response?.ok) {
        const data = response.data ?? {};
        applyReferralPayload(data, { checked: true, failedForm: null, mode });
        if (data.enqueuedDirectorL2 && hasDirectorL2QueueUiElements()) {
          void hydrateDirectorL2QueueState();
        }
        const isNoForms = response.status === "no_available_forms";
        const isAlreadySigned =
          response.status === "already_signed" || response.status === "already_signed_available";
        const bannerType = isNoForms ? "warning" : isAlreadySigned ? "info" : "success";
        renderReferralStatus(
          bannerType,
          response.message ||
            (isRaVien
              ? "Đã gán kí 4 tờ ra viện thành công."
              : "Đã gán kí 4 tờ chuyển tuyến thành công.")
        );
        return;
      }

      if (response?.data && typeof response.data === "object") {
        applyReferralPayload(response.data, {
          checked: true,
          failedForm: response.failedForm ?? null,
          mode,
        });
      } else if (response?.failedForm) {
        referralState = {
          ...referralState,
          checked: true,
          failedForm: response.failedForm,
        };
        syncReferralUI();
      }

      const respAddr = normalizeAddressText(response?.patientAddress);
      if (respAddr) {
        patientAddress = respAddr;
        syncPatientAddressUI();
      }
      if (response?.code === "NO_CONSULTATION_FOUND") {
        handleNoConsultationFound(response);
        return;
      }

      if (isAuthFailureCode(response?.code)) {
        markAuthDisconnected();
      }
      const { message, details } = buildReferralFailureStatus(
        response,
        isRaVien ? "Không thể gán kí 4 tờ ra viện." : "Không thể gán kí 4 tờ chuyển tuyến."
      );
      renderReferralStatus("error", message, details);
    } catch (error) {
      if (reqSeq !== referralActionSeq) {
        return;
      }
      renderReferralStatus("error", formatRuntimeError(error, "Lỗi giao tiếp với Service Worker."));
    } finally {
      if (reqSeq === referralActionSeq) {
        referralState = {
          ...referralState,
          busy: false,
        };
        syncReferralUI();
      }
    }
  }

  dischargeSignBtn?.addEventListener("click", () => {
    if (dischargeSignBtn.hidden) {
      return;
    }
    triggerFourFormSign(DISCHARGE_MODES.RA_VIEN);
  });

  referralSignBtn?.addEventListener("click", () => {
    if (referralSignBtn.hidden) {
      return;
    }
    triggerFourFormSign(DISCHARGE_MODES.CHUYEN_TUYEN);
  });

  directorSignBtn?.addEventListener("click", async () => {
    const currentDisplay = getDirectorDisplayState();
    if (
      !isInpatientPatientContext() ||
      directorBusy ||
      currentDisplay.disabled ||
      !runtime?.sendMessage
    ) {
      return;
    }

    const reqSeq = ++directorActionSeq;
    directorBusy = true;
    syncDirectorUI();
    renderDirectorSignStatus("info", "Đang gán kí thủ trưởng (P036, P060)...");

    try {
      const response = await sendRuntimeRpc(MESSAGE_TYPES.SIGN_DIRECTOR_TWO_FORMS, {
        nbDotDieuTriId: activePatientId,
        settings: { ...savedSettings },
      });

      if (reqSeq !== directorActionSeq) {
        return;
      }

      if (response?.data?.directorTwoForms) {
        referralState = {
          ...referralState,
          checked: true,
          directorTwoForms: response.data.directorTwoForms,
        };
        syncDirectorUI();
        if (hasDirectorL2QueueUiElements()) {
          void hydrateDirectorL2QueueState();
        }
      }

      if (response?.ok) {
        renderDirectorSignStatus(
          response.status === "already_signed" ? "info" : "success",
          response.message || "Đã gán kí thủ trưởng (P036, P060) thành công."
        );
        return;
      }

      if (isAuthFailureCode(response?.code)) {
        markAuthDisconnected();
        renderDirectorSignStatus(
          "error",
          appendReconnectGuidance(
            response?.message || "Phiên đăng nhập đã hết hạn.",
            response?.code
          )
        );
        return;
      }

      if (
        response?.partial ||
        response?.code === "LEVEL1_NOT_DIGITALLY_SIGNED" ||
        response?.code === "MISSING_LICH_SU_KY_ID" ||
        response?.code === "NO_DIRECTOR_FORMS"
      ) {
        const mainMessage =
          response?.message || "Một số phiếu chưa thể gán kí thủ trưởng.";
        const failedItems = Array.isArray(response?.data?.failedItems)
          ? response.data.failedItems
          : [];
        const details = failedItems
          .map((item) => item?.message)
          .filter(
            (msg) =>
              typeof msg === "string" &&
              msg.trim() !== "" &&
              !mainMessage.includes(msg.trim())
          );
        renderDirectorSignStatus("warning", mainMessage, details);
        return;
      }

      renderDirectorSignStatus(
        "error",
        appendReconnectGuidance(
          response?.message || "Không thể gán kí thủ trưởng (P036, P060).",
          response?.code
        )
      );
    } catch (error) {
      if (reqSeq !== directorActionSeq) {
        return;
      }
      renderDirectorSignStatus("error", formatRuntimeError(error, "Lỗi giao tiếp với Service Worker."));
    } finally {
      if (reqSeq === directorActionSeq) {
        directorBusy = false;
        syncDirectorUI();
      }
    }
  });

  consultAutofillBtn?.addEventListener("click", async () => {
    if ((!activePatientId && !activeConsultationId) || isConsultationAutofilling) {
      return;
    }
    if (activeTabId == null) {
      renderConsultationAutofillStatus("error", "Không xác định được tab HIS đang mở.");
      return;
    }

    isConsultationAutofilling = true;
    syncConsultationUI();
    renderConsultationAutofillStatus("info", "Đang tự động điền Biên bản hội chẩn...");

    try {
      const response = await sendMessageToTab(tabs, runtime, activeTabId, {
        type: MESSAGE_TYPES.RUN_CONSULTATION_AUTOFILL_FROM_POPUP,
        ...(activePatientId ? { nbDotDieuTriId: activePatientId } : {}),
        ...(activeConsultationId ? { consultationId: activeConsultationId } : {}),
        source: "popup",
      });

      if (!response.ok) {
        renderConsultationAutofillStatus(
          response.code === "CONSULTATION_NOT_OPEN" ? "warning" : "error",
          response.message || "Không thể tự động điền Biên bản hội chẩn."
        );
        return;
      }
      if (response.status === "cancelled") {
        renderConsultationAutofillStatus("info", response.message || "Đã hủy tự động điền.");
        return;
      }
      if (response.warningCount > 0) {
        const details = (response.warnings ?? []).map((w) => w?.message || String(w?.label || ""));
        renderConsultationAutofillStatus("warning", response.message, details);
        return;
      }
      renderConsultationAutofillStatus(
        "success",
        response.message || "Đã điền thông tin Hội chẩn (Chưa lưu — vui lòng kiểm tra trước khi Lưu)."
      );
    } finally {
      isConsultationAutofilling = false;
      syncConsultationUI();
    }
  });

  consultExtractCheckBtn?.addEventListener("click", () => {
    checkConsultationStatus();
  });

  consultExtractSignBtn?.addEventListener("click", async () => {
    const display = computeConsultationExtractDisplay(consultationExtractState);
    if (
      !display.canSign ||
      consultationExtractState.busy ||
      (!activePatientId && !activeConsultationId) ||
      !runtime?.sendMessage
    ) {
      return;
    }

    const reqSeq = ++consultationSignSeq;
    const targetConsultationId =
      consultationExtractState.targetConsultation?.id ?? activeConsultationId ?? null;

    consultationExtractState = {
      ...consultationExtractState,
      busy: true,
      error: null,
    };
    syncConsultationExtractUI();
    renderConsultationExtractStatus("info", "Đang gán ký Trích biên bản hội chẩn (P205)...");

    try {
      const response = await sendRuntimeRpc(MESSAGE_TYPES.SIGN_CONSULTATION_EXTRACT, {
        ...(activePatientId ? { nbDotDieuTriId: activePatientId } : {}),
        ...(targetConsultationId ? { consultationId: String(targetConsultationId) } : {}),
      });

      if (reqSeq !== consultationSignSeq) {
        return;
      }

      if (response?.ok) {
        consultationExtractServerLoaded = true;
        const resolvedConsultationId =
          response.data?.consultationId ??
          consultationExtractState.latestConsultation?.id ??
          targetConsultationId ??
          null;
        consultationExtractState = {
          ...consultationExtractState,
          remembered: false,
          checked: true,
          busy: false,
          hasConsultations: true,
          hasUnsignedExtract: false,
          allSigned: true,
          signerName: response.data?.signerName ?? consultationExtractState.signerName,
          latestConsultation: {
            ...(consultationExtractState.latestConsultation ?? {}),
            ...(response.data ?? {}),
            id: resolvedConsultationId,
            signed: true,
            level1DigitallySigned:
              response.data?.level1DigitallySigned ??
              consultationExtractState.latestConsultation?.level1DigitallySigned ??
              false,
            level2Signed:
              response.data?.level2Signed ??
              consultationExtractState.latestConsultation?.level2Signed ??
              false,
            chair:
              response.data?.chair ??
              consultationExtractState.latestConsultation?.chair ??
              null,
          },
          targetConsultation: null,
          error: null,
        };
        syncConsultationExtractUI();
        if (response.data?.enqueuedL2 && hasP205L2QueueUiElements()) {
          void hydrateP205L2QueueState();
        }
        renderConsultationExtractStatus(
          response.status === "already_signed" ? "info" : "success",
          response.message || "Đã gán ký Trích biên bản hội chẩn (P205) thành công."
        );
        return;
      }

      if (response?.code === "NO_CONSULTATION_FOUND") {
        handleNoConsultationFound(response);
        return;
      }

      if (isAuthFailureCode(response?.code)) {
        markAuthDisconnected();
      }
      const errMessage = appendReconnectGuidance(
        response?.message || "Không thể gán ký Trích biên bản hội chẩn.",
        response?.code
      );
      consultationExtractState = {
        ...consultationExtractState,
        busy: false,
        error: errMessage,
      };
      syncConsultationExtractUI();
      renderConsultationExtractStatus("error", errMessage);
    } catch (error) {
      if (reqSeq !== consultationSignSeq) {
        return;
      }
      const errMessage = formatRuntimeError(error, "Lỗi giao tiếp với Service Worker.");
      consultationExtractState = {
        ...consultationExtractState,
        busy: false,
        error: errMessage,
      };
      syncConsultationExtractUI();
      renderConsultationExtractStatus("error", errMessage);
    }
  });

  function renderP205BatchSnapshotStatus({ recovered = false, display = null } = {}) {
    const resolvedDisplay =
      display ??
      computeP205L2QueueDisplay({
        queue: p205L2Queue,
        batchState: p205L2BatchState,
        hasAuthToken,
        loading: p205BatchBusy || p205QueueLoading,
        batchStateSanitized: true,
      });
    if (p205L2BatchState.running) {
      renderP205L2BatchStatus("info", resolvedDisplay.summaryText);
    } else if (recovered) {
      renderP205L2BatchStatus(
        "warning",
        "Phiên chạy hàng loạt trước bị gián đoạn — các ca còn lại đã sẵn sàng chạy tiếp."
      );
    } else if (p205L2BatchState.authStopped) {
      renderP205L2BatchStatus("error", resolvedDisplay.summaryText);
    } else if (p205L2BatchState.finishedAt !== null && p205L2BatchState.total > 0) {
      const tone =
        p205L2BatchState.failedCount > 0 || p205L2BatchState.waitingL1Count > 0
          ? "warning"
          : "success";
      renderP205L2BatchStatus(tone, resolvedDisplay.summaryText);
    }
  }

  function applyRememberedP205SignedStatus() {
    const contextKey = `${activePatientId ?? ""}::${activeConsultationId ?? ""}`;
    if (contextKey !== lastConsultationContextKey) {
      lastConsultationContextKey = contextKey;
      consultationExtractServerLoaded = false;
    }
    if (consultationExtractServerLoaded || (!activePatientId && !activeConsultationId)) {
      return false;
    }
    const record = findLatestP205SignedRecord(p205SignedCache, {
      consultationId: activeConsultationId,
      patientId: activePatientId,
    });
    if (!record) {
      return false;
    }
    const chair =
      record.chairCode || record.chairName
        ? { id: null, code: record.chairCode, name: record.chairName }
        : null;
    const level1Signed = Boolean(
      record.level1Signed || record.level1DigitallySigned || record.level2Signed
    );
    const latestConsult = {
      id: record.consultationId,
      signed: level1Signed,
      level1DigitallySigned: Boolean(record.level1DigitallySigned),
      level2Signed: Boolean(record.level2Signed),
      level1TrangThai: record.level1TrangThai,
      level2TrangThai: record.level2TrangThai,
      signerName: record.signerName ?? null,
      level2SignerName: record.level2SignerName ?? null,
      chair,
    };
    consultationExtractState = {
      ...consultationExtractState,
      remembered: true,
      checked: true,
      hasConsultations: true,
      hasUnsignedExtract: !level1Signed,
      allSigned: level1Signed,
      targetConsultation: level1Signed ? null : latestConsult,
      latestConsultation: latestConsult,
      signerName: record.signerName ?? null,
      level1DigitallySigned: Boolean(record.level1DigitallySigned),
      level2Signed: Boolean(record.level2Signed),
      level2SignerName: record.level2SignerName ?? null,
    };
    syncConsultationExtractUI();
    return true;
  }

  async function hydrateP205SignedCache() {
    if (cleanedUp || typeof storage?.get !== "function") {
      return null;
    }
    const cacheKey = getP205SignedCacheStorageKey(getActiveApiOrigin());
    try {
      const stored = await storage.get(cacheKey);
      if (cleanedUp) {
        return null;
      }
      p205SignedCache = sanitizeP205SignedCache(stored?.[cacheKey]);
      p205SignedCacheLoaded = true;
      applyRememberedP205SignedStatus();
      return p205SignedCache;
    } catch {
      return null;
    }
  }

  async function hydrateP205L2QueueState() {
    if (!hasP205L2QueueUiElements() || !runtime?.sendMessage || cleanedUp) {
      return null;
    }
    const reqSeq = ++p205QueueActionSeq;
    try {
      const res = await sendRuntimeRpc(MESSAGE_TYPES.GET_P205_L2_QUEUE_STATE);
      if (reqSeq !== p205QueueActionSeq || cleanedUp) {
        return null;
      }
      if (res?.ok && res.data) {
        p205L2Queue = sanitizeP205L2Queue(res.data.queue);
        p205L2BatchState = sanitizeP205L2BatchState(res.data.batchState);
        const display = syncP205L2QueueUI({ renderList: true });
        syncConsultationExtractUI();
        if (!isConsultationTabActive()) {
          p205BatchStatusDirty = Boolean(
            res.data.recovered ||
              p205L2BatchState.running ||
              p205L2BatchState.authStopped ||
              (p205L2BatchState.finishedAt !== null && p205L2BatchState.total > 0)
          );
        } else {
          p205BatchStatusDirty = false;
          renderP205BatchSnapshotStatus({ recovered: Boolean(res.data.recovered), display });
        }
      }
      return res;
    } catch {
      return null;
    }
  }

  async function runP205QueueMutation(messageType, payload, fallbackErr, onOk) {
    if (p205BatchBusy || p205QueueLoading || p205L2BatchState.running || !runtime?.sendMessage) {
      return null;
    }
    const reqSeq = ++p205QueueActionSeq;
    let queueUpdated = false;
    p205QueueLoading = true;
    syncP205L2QueueUI({ renderList: false });
    syncConsultationExtractUI();
    try {
      const res = await sendRuntimeRpc(messageType, payload);
      if (reqSeq !== p205QueueActionSeq || cleanedUp) {
        return null;
      }
      if (res?.ok) {
        onOk(res);
        queueUpdated = true;
      } else {
        renderP205L2BatchStatus("error", res?.message || fallbackErr);
      }
      return res;
    } catch (error) {
      if (reqSeq === p205QueueActionSeq && !cleanedUp) {
        renderP205L2BatchStatus("error", formatRuntimeError(error, fallbackErr));
      }
      return null;
    } finally {
      if (reqSeq === p205QueueActionSeq) {
        p205QueueLoading = false;
        syncP205L2QueueUI({ renderList: queueUpdated });
        syncConsultationExtractUI();
      }
    }
  }

  function removeP205L2QueueEntry(consultationId) {
    if (!consultationId) {
      return Promise.resolve(null);
    }
    return runP205QueueMutation(
      MESSAGE_TYPES.REMOVE_P205_L2_QUEUE_ITEM,
      { consultationId: String(consultationId) },
      "Không thể xóa mục khỏi DS chờ ký Chủ tọa.",
      (res) => {
        if (res.data) {
          p205L2Queue = sanitizeP205L2Queue(res.data.queue);
        }
        renderP205L2BatchStatus(null, "");
      }
    );
  }

  consultExtractEnqueueBtn?.addEventListener("click", () => {
    const consult =
      consultationExtractState.latestConsultation ?? consultationExtractState.targetConsultation;
    const consultationId = consult?.id ?? activeConsultationId ?? null;
    if (!activePatientId || !consultationId) {
      return;
    }
    const chair = consult?.chair ?? null;
    void runP205QueueMutation(
      MESSAGE_TYPES.ADD_P205_L2_QUEUE_ITEM,
      {
        nbDotDieuTriId: activePatientId,
        consultationId: String(consultationId),
        maHoSo: consult?.maHoSo ?? null,
        patientName: consult?.patientName ?? null,
        lichSuKyId: consult?.lichSuKyId ?? null,
        chairId: chair?.id ?? null,
        chairCode: chair?.code ?? chair?.ma ?? null,
        chairName: chair?.name ?? chair?.ten ?? null,
      },
      "Không thể lưu vào DS chờ ký Chủ tọa.",
      (res) => {
        if (res.data) {
          p205L2Queue = sanitizeP205L2Queue(res.data.queue);
        }
        renderP205L2BatchStatus("info", `Đã lưu BB #${consultationId} vào DS chờ ký Chủ tọa.`);
      }
    );
  });

  p205L2QueueClearBtn?.addEventListener("click", () => {
    if (p205L2Queue.length === 0) {
      return;
    }
    void runP205QueueMutation(
      MESSAGE_TYPES.CLEAR_P205_L2_QUEUE,
      {},
      "Không thể xóa DS chờ ký Chủ tọa.",
      () => {
        p205L2Queue = [];
        p205L2BatchState = sanitizeP205L2BatchState(null);
        renderP205L2BatchStatus(null, "");
      }
    );
  });

  p205L2BatchBtn?.addEventListener("click", async () => {
    const display = computeP205L2QueueDisplay({
      queue: p205L2Queue,
      batchState: p205L2BatchState,
      hasAuthToken,
      loading: p205BatchBusy || p205QueueLoading,
      batchStateSanitized: true,
    });
    if (!display.canRunBatch || !runtime?.sendMessage) {
      return;
    }
    const reqSeq = ++p205QueueActionSeq;
    let queueUpdated = false;
    p205BatchBusy = true;
    syncP205L2QueueUI({ renderList: false });
    renderP205L2BatchStatus("info", "Đang gán ký Chủ tọa hàng loạt...");
    try {
      const res = await sendRuntimeRpc(MESSAGE_TYPES.RUN_P205_L2_BATCH_SIGN, {
        settings: { ...savedSettings },
      });
      if (reqSeq !== p205QueueActionSeq || cleanedUp) {
        return;
      }
      if (Array.isArray(res?.data?.queue)) {
        p205L2Queue = sanitizeP205L2Queue(res.data.queue);
        queueUpdated = true;
      }
      if (res?.data?.batchState) {
        p205L2BatchState = sanitizeP205L2BatchState(res.data.batchState);
      }
      if (res?.authStopped || isAuthFailureCode(res?.code)) {
        markAuthDisconnected();
        renderP205L2BatchStatus(
          "error",
          appendReconnectGuidance(
            res?.message || p205L2BatchState.lastMessage || "Phiên đăng nhập HIS đã hết hạn.",
            res?.code
          )
        );
        return;
      }
      if (res?.ok) {
        const nextDisplay = computeP205L2QueueDisplay({
          queue: p205L2Queue,
          batchState: p205L2BatchState,
          hasAuthToken,
          batchStateSanitized: true,
        });
        const tone =
          res.data?.failedCount > 0 || res.data?.waitingL1Count > 0
            ? "warning"
            : res.status === "empty"
              ? "info"
              : "success";
        renderP205L2BatchStatus(tone, res.message || nextDisplay.summaryText);
        return;
      }
      renderP205L2BatchStatus(
        "error",
        appendReconnectGuidance(res?.message || "Không thể gán ký Chủ tọa hàng loạt.", res?.code)
      );
    } catch (error) {
      if (reqSeq === p205QueueActionSeq && !cleanedUp) {
        renderP205L2BatchStatus("error", formatRuntimeError(error, "Lỗi giao tiếp với Service Worker."));
      }
    } finally {
      if (reqSeq === p205QueueActionSeq) {
        p205BatchBusy = false;
        syncP205L2QueueUI({ renderList: queueUpdated });
        syncConsultationExtractUI();
      }
    }
  });

  async function hydrateDirectorL2QueueState() {
    if (!hasDirectorL2QueueUiElements() || !runtime?.sendMessage || cleanedUp) {
      return null;
    }
    const reqSeq = ++directorQueueActionSeq;
    try {
      const res = await sendRuntimeRpc(MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE);
      if (reqSeq !== directorQueueActionSeq || cleanedUp) {
        return null;
      }
      if (res?.ok && res.data) {
        directorL2Queue = sanitizeDirectorL2Queue(res.data.queue);
        directorL2BatchState = sanitizeDirectorL2BatchState(res.data.batchState);
        const display = syncDirectorL2QueueUI({ renderList: true });
        if (!isDischargeTabActive()) {
          directorBatchStatusDirty = Boolean(
            res.data.recovered ||
              directorL2BatchState.running ||
              directorL2BatchState.authStopped ||
              (directorL2BatchState.finishedAt !== null && directorL2BatchState.total > 0) ||
              (!hasAuthToken && directorL2Queue.length > 0)
          );
        } else {
          directorBatchStatusDirty = false;
          renderDirectorBatchSnapshotStatus({ recovered: Boolean(res.data.recovered), display });
        }
      }
      return res;
    } catch {
      return null;
    }
  }

  async function runDirectorQueueMutation(messageType, payload, fallbackErr, onOk) {
    if (
      directorBatchBusy ||
      directorQueueLoading ||
      directorL2BatchState.running ||
      !runtime?.sendMessage
    ) {
      return null;
    }
    const reqSeq = ++directorQueueActionSeq;
    let queueUpdated = false;
    directorQueueLoading = true;
    syncDirectorL2QueueUI({ renderList: false });
    try {
      const res = await sendRuntimeRpc(messageType, payload);
      if (reqSeq !== directorQueueActionSeq || cleanedUp) {
        return null;
      }
      if (res?.ok) {
        onOk(res);
        queueUpdated = true;
      } else {
        renderDirectorL2BatchStatus("error", res?.message || fallbackErr);
      }
      return res;
    } catch (error) {
      if (reqSeq === directorQueueActionSeq && !cleanedUp) {
        renderDirectorL2BatchStatus("error", formatRuntimeError(error, fallbackErr));
      }
      return null;
    } finally {
      if (reqSeq === directorQueueActionSeq) {
        directorQueueLoading = false;
        syncDirectorL2QueueUI({ renderList: queueUpdated });
      }
    }
  }

  async function removeDirectorL2QueueEntry(patientId, removedIndex = 0) {
    if (!patientId) {
      return null;
    }
    let removedOk = false;
    const res = await runDirectorQueueMutation(
      MESSAGE_TYPES.REMOVE_DIRECTOR_L2_QUEUE_ITEM,
      { patientId: String(patientId) },
      "Không thể xóa bệnh nhân khỏi DS chờ gán kí Thủ trưởng.",
      (okRes) => {
        if (okRes.data) {
          directorL2Queue = sanitizeDirectorL2Queue(okRes.data.queue);
        }
        removedOk = true;
        renderDirectorL2BatchStatus(null, "");
      }
    );
    if (removedOk && !cleanedUp) {
      focusAfterDirectorRowRemoval(removedIndex);
    }
    return res;
  }

  directorQueueEnqueueBtn?.addEventListener("click", () => {
    if (!isInpatientPatientContext() || directorQueueEnqueueBtn.disabled) {
      return;
    }
    const targetPatientId = String(activePatientId);
    const formsSnapshot = buildDirectorFormsSnapshot(referralState.directorTwoForms);
    void runDirectorQueueMutation(
      MESSAGE_TYPES.ADD_DIRECTOR_L2_QUEUE_ITEM,
      {
        nbDotDieuTriId: targetPatientId,
        formsSnapshot,
        patientName: referralState.patientName ?? null,
        maHoSo: referralState.maHoSo ?? null,
      },
      "Không thể lưu bệnh nhân vào DS chờ gán kí Thủ trưởng.",
      (res) => {
        if (res.data) {
          directorL2Queue = sanitizeDirectorL2Queue(res.data.queue);
        }
        renderDirectorL2BatchStatus(
          "info",
          `Đã lưu BN #${targetPatientId} vào DS chờ gán kí Thủ trưởng.`
        );
      }
    );
  });

  directorQueueClearBtn?.addEventListener("click", () => {
    if (directorL2Queue.length === 0) {
      return;
    }
    void runDirectorQueueMutation(
      MESSAGE_TYPES.CLEAR_DIRECTOR_L2_QUEUE,
      {},
      "Không thể xóa DS chờ gán kí Thủ trưởng.",
      () => {
        directorL2Queue = [];
        directorL2BatchState = sanitizeDirectorL2BatchState(null);
        renderDirectorL2BatchStatus(null, "");
      }
    );
  });

  directorQueueBatchBtn?.addEventListener("click", async () => {
    const display = computeDirectorL2QueueDisplay({
      queue: directorL2Queue,
      batchState: directorL2BatchState,
      hasAuthToken,
      loading: directorBatchBusy || directorQueueLoading,
      batchStateSanitized: true,
      directorCode: savedSettings.hospitalDirectorCode,
      directorName: savedSettings.hospitalDirectorName,
    });
    if (!display.canRunBatch || !runtime?.sendMessage) {
      return;
    }
    const reqSeq = ++directorQueueActionSeq;
    const activeIdInSnapshot =
      activePatientId &&
      directorL2Queue.some((item) => String(item?.patientId ?? "") === String(activePatientId));
    let queueUpdated = false;
    directorBatchBusy = true;
    syncDirectorL2QueueUI({ renderList: false });
    renderDirectorL2BatchStatus("info", "Đang gán kí Thủ trưởng hàng loạt...");
    try {
      const res = await sendRuntimeRpc(MESSAGE_TYPES.RUN_DIRECTOR_L2_BATCH_SIGN, {
        settings: { ...savedSettings },
      });
      if (reqSeq !== directorQueueActionSeq || cleanedUp) {
        return;
      }
      if (Array.isArray(res?.data?.queue)) {
        directorL2Queue = sanitizeDirectorL2Queue(res.data.queue);
        queueUpdated = true;
      }
      if (res?.data?.batchState) {
        directorL2BatchState = sanitizeDirectorL2BatchState(res.data.batchState);
      }
      if (res?.authStopped || isAuthFailureCode(res?.code)) {
        markAuthDisconnected();
        renderDirectorL2BatchStatus(
          "error",
          appendReconnectGuidance(
            res?.message ||
              directorL2BatchState.lastMessage ||
              "Phiên đăng nhập HIS đã hết hạn.",
            res?.code
          )
        );
        return;
      }
      if (res?.ok) {
        const nextDisplay = computeDirectorL2QueueDisplay({
          queue: directorL2Queue,
          batchState: directorL2BatchState,
          hasAuthToken,
          batchStateSanitized: true,
          directorCode: savedSettings.hospitalDirectorCode,
          directorName: savedSettings.hospitalDirectorName,
        });
        const tone =
          res.data?.failedCount > 0 ||
          res.data?.waitingL1Count > 0 ||
          res.data?.partialCount > 0
            ? "warning"
            : res.status === "empty"
              ? "info"
              : "success";
        renderDirectorL2BatchStatus(tone, res.message || nextDisplay.summaryText);
        if (activeIdInSnapshot && hasAuthToken) {
          void hydrateReferralStatus();
        }
        return;
      }
      renderDirectorL2BatchStatus(
        "error",
        appendReconnectGuidance(
          res?.message || "Không thể gán kí Thủ trưởng hàng loạt.",
          res?.code
        )
      );
    } catch (error) {
      if (reqSeq === directorQueueActionSeq && !cleanedUp) {
        renderDirectorL2BatchStatus(
          "error",
          formatRuntimeError(error, "Lỗi giao tiếp với Service Worker.")
        );
      }
    } finally {
      if (reqSeq === directorQueueActionSeq) {
        directorBatchBusy = false;
        syncDirectorL2QueueUI({ renderList: queueUpdated });
      }
    }
  });

  function selectPopupPreopCase(nextCase, { focusBtn = null } = {}) {
    if (preopCaseLungBtn?.disabled || preopCaseCoBtn?.disabled) {
      return;
    }
    userSelectedPreopCase = true;
    activePreopTemplateCase = normalizeTemplateCase(nextCase);
    syncPreopUI();
    focusBtn?.focus?.();
  }

  preopCaseLungBtn?.addEventListener("click", () => {
    selectPopupPreopCase(TEMPLATE_CASES.LUNG);
  });

  preopCaseCoBtn?.addEventListener("click", () => {
    selectPopupPreopCase(TEMPLATE_CASES.CO);
  });

  function handlePopupPreopSegmentKeydown(currentCase, event) {
    if (!event || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) {
      return;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    if (preopCaseLungBtn?.disabled || preopCaseCoBtn?.disabled) {
      return;
    }
    const nextCase =
      currentCase === TEMPLATE_CASES.LUNG ? TEMPLATE_CASES.CO : TEMPLATE_CASES.LUNG;
    const targetBtn = nextCase === TEMPLATE_CASES.LUNG ? preopCaseLungBtn : preopCaseCoBtn;
    selectPopupPreopCase(nextCase, { focusBtn: targetBtn });
  }

  preopCaseLungBtn?.addEventListener("keydown", (event) => {
    handlePopupPreopSegmentKeydown(TEMPLATE_CASES.LUNG, event);
  });

  preopCaseCoBtn?.addEventListener("keydown", (event) => {
    handlePopupPreopSegmentKeydown(TEMPLATE_CASES.CO, event);
  });

  preopCareDateSelectEl?.addEventListener("change", () => {
    preopCareDateOffset = normalizeDateOffset(
      preopCareDateSelectEl.value,
      PREOP_CARE_DEFAULT_DATE_OFFSET
    );
  });

  preopMealDateSelectEl?.addEventListener("change", () => {
    preopMealDateOffset = normalizeDateOffset(
      preopMealDateSelectEl.value,
      PREOP_MEAL_DEFAULT_DATE_OFFSET
    );
    syncPreopUI();
  });

  preopCareBtn?.addEventListener("click", () => {
    if (preopCareBtn.disabled) {
      return;
    }
    runPreopAction("care", MESSAGE_TYPES.RUN_PREOP_CARE_LEVEL2, "Đang tạo Chăm sóc cấp 2...", {
      dateOffset: preopCareDateOffset,
      dateKey: findPreopDateKey(preopCareDateOffset),
      templateCase: activePreopTemplateCase,
    });
  });

  preopEnemaBtn?.addEventListener("click", () => {
    if (preopEnemaBtn.disabled) {
      return;
    }
    runPreopAction("enema", MESSAGE_TYPES.RUN_PREOP_ENEMA, "Đang đặt Thụt tháo...");
  });

  preopMedicineBtn?.addEventListener("click", () => {
    if (preopMedicineBtn.disabled) {
      return;
    }
    runPreopAction(
      "medicine",
      MESSAGE_TYPES.RUN_PREOP_MEDICINE,
      "Đang kê thuốc CBM CS & ký P088..."
    );
  });

  preopCementBtn?.addEventListener("click", () => {
    if (preopCementBtn.disabled || preopBusy) {
      return;
    }
    const effectiveOffset = preopCareDateSelectEl
      ? normalizeDateOffset(preopCareDateSelectEl.value, preopCareDateOffset)
      : preopCareDateOffset;
    preopCareDateOffset = effectiveOffset;
    const dateKey = findPreopDateKey(effectiveOffset);
    runPreopAction(
      "cement",
      MESSAGE_TYPES.RUN_PREOP_CEMENT,
      "Đang thực hiện CBM Bơm xi măng (Chăm sóc cấp 2 + Thuốc 21605 + Ký P088)...",
      {
        dateOffset: effectiveOffset,
        dateKey,
        selectedDateKey: dateKey,
        templateCase: activePreopTemplateCase,
      }
    );
  });

  preopMealBtn?.addEventListener("click", () => {
    if (preopMealBtn.disabled) {
      return;
    }
    runPreopAction("meal", MESSAGE_TYPES.RUN_PREOP_MEAL, "Đang đặt Suất ăn & ký P088...", {
      dateOffset: preopMealDateOffset,
      dateKey: findPreopDateKey(preopMealDateOffset),
    });
  });

  // Settings panel listeners
  settingsToggleBtn?.addEventListener("click", () => {
    const isCurrentlyHidden = Boolean(settingsSection?.hidden);
    setSettingsOpen(isCurrentlyHidden);
    if (isCurrentlyHidden && hasAuthToken && !staffCatalogLoaded) {
      loadStaffDirectory();
    }
  });

  settingsBackBtn?.addEventListener("click", () => {
    setSettingsOpen(false);
  });

  settingCaseLungBtn?.addEventListener("click", () => {
    persistSettingsPatch({ templateCase: TEMPLATE_CASES.LUNG }, true);
  });

  settingCaseCoBtn?.addEventListener("click", () => {
    persistSettingsPatch({ templateCase: TEMPLATE_CASES.CO }, true);
  });

  settingModeRaVienBtn?.addEventListener("click", () => {
    persistSettingsPatch({ dischargeMode: DISCHARGE_MODES.RA_VIEN }, true);
  });

  settingModeChuyenTuyenBtn?.addEventListener("click", () => {
    persistSettingsPatch({ dischargeMode: DISCHARGE_MODES.CHUYEN_TUYEN }, true);
  });

  reloadStaffBtn?.addEventListener("click", () => {
    loadStaffDirectory({ forceRefresh: true });
  });

  copyDeptHeadBtn?.addEventListener("click", () => {
    const code = staffPickers.departmentHead.getCode();
    const name = staffPickers.departmentHead.getName();
    staffPickers.hospitalDirector.setValues(code, name, { notify: true });
  });

  clearSecretaryBtn?.addEventListener("click", () => {
    staffPickers.secretary.setValues("", "", { notify: true });
  });

  settingsSaveBtn?.addEventListener("click", () => {
    persistSettingsPatch(collectSettingsFromForm(), true);
  });

  settingsResetBtn?.addEventListener("click", () => {
    persistSettingsPatch({ ...DEFAULT_DISCHARGE_SETTINGS }, true, { forceSyncPickers: true });
  });

  async function queryActiveTabInfo() {
    try {
      if (!tabs?.query) {
        return null;
      }
      const queried = await tabs.query({ active: true, currentWindow: true });
      const activeTab = queried?.[0] ?? null;
      const activeUrl = activeTab?.url ?? "";
      const route = parseHisRoute(activeUrl);
      return {
        activeTabId: activeTab?.id ?? null,
        activeWebOrigin: route.webOrigin,
        activeRouteType: route.routeType,
        activePatientId: route.patientId,
        activeConsultationId: route.consultationId,
      };
    } catch {
      return null;
    }
  }

  let stopObservingSettings = () => {};
  let stopObservingLegend = () => {};
  let stopObservingGuideHint = () => {};
  let stopObservingP205Queue = () => {};
  let preopMessageListener = null;
  let mucAProgressMessageListener = null;
  let mucAVisibilityChangeListener = null;

  if (runtime?.onMessage && typeof runtime.onMessage.addListener === "function") {
    preopMessageListener = (message) => {
      if (!message || message.type !== MESSAGE_TYPES.PREOP_PIPELINE_UPDATED) {
        return false;
      }
      const currentApiOrigin =
        resolveHisOriginContext(activeWebOrigin || capturedWebOrigin)?.apiOrigin ?? null;
      const currentScope = currentApiOrigin ? resolveHisSharedWorkflowScope(currentApiOrigin) : "";
      const msgScope = resolveHisSharedWorkflowScope(message.sharedScope || message.apiOrigin);
      const signerMatches =
        !currentSigner?.nhanVienId ||
        !message.signerNhanVienId ||
        String(message.signerNhanVienId) === String(currentSigner.nhanVienId);
      if (
        activePatientId &&
        currentScope &&
        msgScope === currentScope &&
        String(message.patientId ?? "") === String(activePatientId) &&
        signerMatches &&
        message.pipelineState
      ) {
        preopPipelineState = sanitizePreopSessionState(message.pipelineState);
        preopLazyLoaded = true;
        syncPreopUI();
      }
      return false;
    };
    try {
      runtime.onMessage.addListener(preopMessageListener);
    } catch {
      preopMessageListener = null;
    }

    mucAProgressMessageListener = (message) => {
      if (!message || message.type !== MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED) {
        return false;
      }
      const currentApiOrigin =
        resolveHisOriginContext(activeWebOrigin || capturedWebOrigin)?.apiOrigin ?? null;
      if (
        activePatientId &&
        currentApiOrigin &&
        message.apiOrigin === currentApiOrigin &&
        String(message.patientId ?? "") === String(activePatientId) &&
        typeof message.phase === "string"
      ) {
        mucAPhase = message.phase === MUC_A_PHASES.DONE ? null : message.phase;
        syncMucAUI();
      }
      return false;
    };
    try {
      runtime.onMessage.addListener(mucAProgressMessageListener);
    } catch {
      mucAProgressMessageListener = null;
    }
  }

  mucAVisibilityChangeListener = () => {
    if (doc?.visibilityState === "hidden") {
      void flushMucADraftSave();
    }
  };
  doc?.addEventListener?.("visibilitychange", mucAVisibilityChangeListener);

  if (p205L2QueueListEl) {
    p205QueueListClickListener = (event) => {
      const rawTarget = event?.target;
      let btn =
        typeof rawTarget?.closest === "function"
          ? rawTarget.closest(".p205-l2-remove-btn")
          : null;
      if (!btn && rawTarget) {
        let node = rawTarget;
        while (node && node !== p205L2QueueListEl) {
          if (String(node.className ?? "").split(/\s+/).includes("p205-l2-remove-btn")) {
            btn = node;
            break;
          }
          node = node.parentNode ?? null;
        }
      }
      if (!btn || btn.disabled) {
        return;
      }
      const consultationId = btn.getAttribute?.("data-consultation-id");
      if (consultationId) {
        void removeP205L2QueueEntry(consultationId);
      }
    };
    p205L2QueueListEl.addEventListener?.("click", p205QueueListClickListener);
  }

  function findDelegatedAncestor(container, target, className) {
    if (!target) {
      return null;
    }
    if (typeof target.closest === "function") {
      return target.closest(`.${className}`);
    }
    let node = target;
    while (node && node !== container) {
      if (String(node.className ?? "").split(/\s+/).includes(className)) {
        return node;
      }
      node = node.parentNode ?? null;
    }
    return null;
  }

  if (directorQueueListEl) {
    directorQueueListClickListener = (event) => {
      const rawTarget = event?.target;
      const openBtn = findDelegatedAncestor(
        directorQueueListEl,
        rawTarget,
        "director-queue-open-btn"
      );
      if (openBtn) {
        const patientId = openBtn.getAttribute?.("data-patient-id");
        const url = buildPatientDetailWebUrl(
          patientId,
          activeWebOrigin || capturedWebOrigin || HIS_WEB_ORIGIN
        );
        if (url && tabs?.create) {
          Promise.resolve(tabs.create({ url })).catch(() => {});
        }
        return;
      }
      const removeBtn = findDelegatedAncestor(
        directorQueueListEl,
        rawTarget,
        "director-queue-remove-btn"
      );
      if (!removeBtn || removeBtn.disabled) {
        return;
      }
      const patientId = removeBtn.getAttribute?.("data-patient-id");
      if (!patientId) {
        return;
      }
      const removedIndex = directorL2Queue.findIndex(
        (item) => String(item?.patientId ?? "") === String(patientId)
      );
      void removeDirectorL2QueueEntry(patientId, removedIndex >= 0 ? removedIndex : 0);
    };
    directorQueueListEl.addEventListener?.("click", directorQueueListClickListener);
  }

  function cleanupPopupResources() {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;
    addressFetchSeq += 1;
    void flushMucADraftSave();
    if (copyAddressTimer) {
      clearTimeout(copyAddressTimer);
      copyAddressTimer = null;
    }
    if (copyAddressLiveEl) {
      copyAddressLiveEl.textContent = "";
    }
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (mucADraftTimer) {
      clearTimeout(mucADraftTimer);
      mucADraftTimer = null;
    }
    for (const picker of Object.values(staffPickers)) {
      picker.cleanup?.();
    }
    if (p205QueueListClickListener && p205L2QueueListEl) {
      p205L2QueueListEl.removeEventListener?.("click", p205QueueListClickListener);
      p205QueueListClickListener = null;
    }
    if (directorQueueListClickListener && directorQueueListEl) {
      directorQueueListEl.removeEventListener?.("click", directorQueueListClickListener);
      directorQueueListClickListener = null;
    }
    if (mucAVisibilityChangeListener) {
      doc?.removeEventListener?.("visibilitychange", mucAVisibilityChangeListener);
      mucAVisibilityChangeListener = null;
    }
    if (preopMessageListener && runtime?.onMessage?.removeListener) {
      try {
        runtime.onMessage.removeListener(preopMessageListener);
      } catch {
        // Ignore cleanup errors on invalidated runtime.
      }
      preopMessageListener = null;
    }
    if (mucAProgressMessageListener && runtime?.onMessage?.removeListener) {
      try {
        runtime.onMessage.removeListener(mucAProgressMessageListener);
      } catch {
        // Ignore cleanup errors on invalidated runtime.
      }
      mucAProgressMessageListener = null;
    }
    stopObservingSettings();
    stopObservingLegend();
    stopObservingGuideHint();
    stopObservingP205Queue();
  }

  const getPopupApi = () => ({
    getActiveTab: () => ariaTabs.getActiveTab(),
    setActiveTab: (tabName, options) => ariaTabs.activate(normalizeWidgetTab(tabName), options),
    getStaffPickers: () => staffPickers,
    setDefaultPreopTemplateCase,
    getMucAMountSlot: () => mucASectionEl?.parentNode?.id ?? null,
  });

  win?.addEventListener?.("pagehide", cleanupPopupResources);

  // Parallel startup: load batched local preferences & inspect active tab concurrently.
  const [localPrefs, tabInfo] = await Promise.all([
    loadPopupLocalPreferences({ storage, runtime }),
    queryActiveTabInfo(),
  ]);
  const loadedSettings = localPrefs?.settings ?? { ...DEFAULT_DISCHARGE_SETTINGS };
  const initialFormLegendOpen = Boolean(localPrefs?.formLegendOpen);
  const initialGuideHintDismissed = Boolean(localPrefs?.guideHintDismissed);
  if (cleanedUp) {
    return getPopupApi();
  }
  if (tabInfo) {
    activeTabId = tabInfo.activeTabId;
    activeWebOrigin = tabInfo.activeWebOrigin;
    activeRouteType = tabInfo.activeRouteType;
    activePatientId = tabInfo.activePatientId;
    activeConsultationId = tabInfo.activeConsultationId;
  } else {
    activeTabId = null;
    activeWebOrigin = null;
    activeRouteType = null;
    activePatientId = null;
    activeConsultationId = null;
  }
  syncSettingsUI(loadedSettings, { deferSectionSync: true });

  stopObservingSettings = observeDischargeSettings(
    (nextSettings) => {
      syncSettingsUI(nextSettings);
    },
    { storageOnChanged, runtime }
  );

  if (
    (hasP205L2QueueUiElements() ||
      hasDirectorL2QueueUiElements() ||
      mucANgoaiKhoaInput ||
      consultExtractBadgeEl ||
      consultExtractSignBtn) &&
    typeof storageOnChanged?.addListener === "function"
  ) {
    const onLocalStorageChanged = (changes, areaName) => {
      if (cleanedUp || (areaName !== undefined && areaName !== "local")) {
        return;
      }
      if (!changes || typeof changes !== "object") {
        return;
      }
      if (Object.hasOwn(changes, STORAGE_KEYS.MUC_A_DRAFTS)) {
        mucADraftsCache = sanitizeMucADraftMap(changes[STORAGE_KEYS.MUC_A_DRAFTS]?.newValue);
        mucADraftsCacheLoaded = true;
      }
      const apiOrigin = getActiveApiOrigin();
      const signedCacheKey = getP205SignedCacheStorageKey(apiOrigin);
      if (Object.hasOwn(changes, signedCacheKey)) {
        p205SignedCache = sanitizeP205SignedCache(changes[signedCacheKey]?.newValue);
        p205SignedCacheLoaded = true;
        if (!consultationExtractServerLoaded) {
          applyRememberedP205SignedStatus();
        } else if (consultationExtractState.latestConsultation?.id) {
          const updatedRecord = findLatestP205SignedRecord(p205SignedCache, {
            consultationId: consultationExtractState.latestConsultation.id,
          });
          if (
            updatedRecord &&
            updatedRecord.level2Signed &&
            !consultationExtractState.latestConsultation.level2Signed
          ) {
            consultationExtractState = {
              ...consultationExtractState,
              level2Signed: true,
              level2SignerName:
                updatedRecord.level2SignerName ??
                consultationExtractState.level2SignerName ??
                null,
              latestConsultation: {
                ...consultationExtractState.latestConsultation,
                level2Signed: true,
                level2SignerName:
                  updatedRecord.level2SignerName ??
                  consultationExtractState.latestConsultation.level2SignerName ??
                  null,
              },
            };
            syncConsultationExtractUI();
          }
        }
      }
      if (hasDirectorL2QueueUiElements()) {
        const dQueueKey = getDirectorL2QueueStorageKey(apiOrigin);
        const dBatchKey = getDirectorL2BatchStateStorageKey(apiOrigin);
        const dQueueChanged = Object.hasOwn(changes, dQueueKey);
        const dBatchChanged = Object.hasOwn(changes, dBatchKey);
        if (dQueueChanged) {
          directorL2Queue = sanitizeDirectorL2Queue(changes[dQueueKey]?.newValue);
        }
        if (dBatchChanged) {
          directorL2BatchState = sanitizeDirectorL2BatchState(changes[dBatchKey]?.newValue);
        }
        if (dQueueChanged || dBatchChanged) {
          if (!isDischargeTabActive()) {
            if (dQueueChanged) {
              directorQueueListDirty = true;
            }
            directorQueueHeaderDirty = true;
            if (dBatchChanged) {
              directorBatchStatusDirty = true;
            }
          } else {
            const dDisplay = syncDirectorL2QueueUI({ renderList: dQueueChanged });
            if (dBatchChanged) {
              directorBatchStatusDirty = false;
              renderDirectorBatchSnapshotStatus({ display: dDisplay });
            }
          }
        }
      }
      if (!hasP205L2QueueUiElements()) {
        return;
      }
      const queueKey = getP205L2QueueStorageKey(apiOrigin);
      const batchKey = getP205L2BatchStateStorageKey(apiOrigin);
      const queueChanged = Object.hasOwn(changes, queueKey);
      const batchChanged = Object.hasOwn(changes, batchKey);
      if (queueChanged) {
        p205L2Queue = sanitizeP205L2Queue(changes[queueKey]?.newValue);
      }
      if (batchChanged) {
        p205L2BatchState = sanitizeP205L2BatchState(changes[batchKey]?.newValue);
      }
      if (queueChanged || batchChanged) {
        if (!isConsultationTabActive()) {
          if (queueChanged) {
            p205QueueListDirty = true;
          }
          p205QueueHeaderDirty = true;
          if (batchChanged) {
            p205BatchStatusDirty = true;
          }
          return;
        }
        const display = syncP205L2QueueUI({ renderList: queueChanged });
        if (batchChanged) {
          p205BatchStatusDirty = false;
          renderP205BatchSnapshotStatus({ display });
        }
        if (queueChanged) {
          syncConsultationExtractUI();
        }
      }
    };
    storageOnChanged.addListener(onLocalStorageChanged);
    stopObservingP205Queue = () => {
      try {
        storageOnChanged.removeListener?.(onLocalStorageChanged);
      } catch {
        // Ignore cleanup errors on invalidated runtime.
      }
    };
  }

  renderFormLegendRows(formLegendListEl, doc);
  let lastSyncedLegendOpen = Boolean(formLegendEl?.open);
  const applyFormLegendOpen = (nextOpen) => {
    const normalized = Boolean(nextOpen);
    lastSyncedLegendOpen = normalized;
    if (formLegendEl && Boolean(formLegendEl.open) !== normalized) {
      formLegendEl.open = normalized;
    }
  };
  if (formLegendEl) {
    formLegendEl.addEventListener("toggle", () => {
      const nextOpen = Boolean(formLegendEl.open);
      if (nextOpen === lastSyncedLegendOpen) {
        return;
      }
      lastSyncedLegendOpen = nextOpen;
      void saveFormLegendOpen(nextOpen, { storage, runtime });
    });
    stopObservingLegend = subscribeFormLegendOpen(
      (nextOpen) => {
        applyFormLegendOpen(nextOpen);
      },
      { storageOnChanged, runtime }
    );
    applyFormLegendOpen(initialFormLegendOpen);
  }

  const applyGuideHintDismissed = (dismissed) => {
    if (guideOnboardingBannerEl) {
      guideOnboardingBannerEl.hidden = Boolean(dismissed);
    }
  };
  const dismissGuideOnboardingHint = () => {
    applyGuideHintDismissed(true);
    void saveGuideHintDismissed(true, { storage, runtime });
  };
  const openGuidePage = (sectionHash = null, { dismissHint = false } = {}) => {
    const url = buildGuidePageUrl(runtime?.getURL?.(GUIDE_PAGE_PATH), sectionHash);
    if (url && tabs?.create) {
      Promise.resolve(tabs.create({ url })).catch(() => {});
    }
    if (dismissHint) {
      dismissGuideOnboardingHint();
    }
  };
  applyGuideHintDismissed(initialGuideHintDismissed);
  stopObservingGuideHint = subscribeGuideHintDismissed(
    (nextDismissed) => {
      applyGuideHintDismissed(nextDismissed);
    },
    { storageOnChanged, runtime }
  );
  guideOpenBtn?.addEventListener?.("click", () => {
    openGuidePage(null, { dismissHint: true });
  });
  guideOnboardingOpenBtn?.addEventListener?.("click", () => {
    openGuidePage(GUIDE_SECTION_IDS.QUICKSTART, { dismissHint: true });
  });
  guideOnboardingDismissBtn?.addEventListener?.("click", () => {
    dismissGuideOnboardingHint();
  });
  authErrorGuideBtn?.addEventListener?.("click", () => {
    openGuidePage(GUIDE_SECTION_IDS.TROUBLESHOOT_SESSION);
  });
  formLegendGuideBtn?.addEventListener?.("click", () => {
    openGuidePage(GUIDE_SECTION_IDS.FORM_CODES);
  });

  syncOriginChipUI();
  if (
    !userPinnedTab &&
    (activeRouteType === "consultation_create" ||
      activeRouteType === "consultation_detail" ||
      isClinicConsultationRoute())
  ) {
    ariaTabs.activate("consultation", { moveFocus: false, userInitiated: false });
  } else if (!userPinnedTab) {
    ariaTabs.activate("discharge", { moveFocus: false, userInitiated: false });
  }

  // Load auth status from Service Worker scoped to active tab origin (or multi-origin snapshot on non-HIS tabs)
  try {
    if (runtime?.sendMessage) {
      const auth = await sendRuntimeRpc(MESSAGE_TYPES.GET_AUTH_STATUS);
      if (cleanedUp) {
        return getPopupApi();
      }
      if (auth?.webOrigin) {
        capturedWebOrigin = auth.webOrigin;
      }
      if (auth?.ok && auth.hasToken && !auth.signer?.isExpired) {
        hasAuthToken = true;
        currentSigner = auth.signer ?? null;
        setAuthErrorBanner(null);
      } else {
        hasAuthToken = false;
        currentSigner = null;
        setAuthErrorBanner("Chưa có token — hãy F5 trang HIS");
      }
    }
  } catch {
    hasAuthToken = false;
    currentSigner = null;
    setAuthErrorBanner("Không thể kiểm tra trạng thái");
  }
  if (cleanedUp) {
    return getPopupApi();
  }

  if (staffStatusEl && !hasAuthToken) {
    staffStatusEl.textContent = "Chưa kết nối HIS — có thể nhập mã nhân viên thủ công.";
  }

  // Resolve patientId on /bien-ban-hoi-chan/chi-tiet/{id} routes when nbDotDieuTriId is absent in URL
  if (
    activeWebOrigin &&
    !activePatientId &&
    activeConsultationId &&
    hasAuthToken &&
    runtime?.sendMessage
  ) {
    await ensureActivePatientId();
  }
  if (cleanedUp) {
    return getPopupApi();
  }

  if (autofillBtn) {
    autofillBtn.disabled = !isInpatientPatientContext();
  }

  syncCoverSheetUI();
  syncMucAUI();
  syncPatientAddressUI();
  syncReferralUI();
  syncConsultationUI();
  syncConsultationExtractUI();
  syncP205L2QueueUI();
  syncDirectorL2QueueUI();
  syncPreopUI();

  async function hydrateCoverSheetStatus() {
    if (
      !isInpatientPatientContext() ||
      !hasAuthToken ||
      !runtime?.sendMessage ||
      (!coverSheetSignBtn && !coverSheetBadgeEl && !mucABadgeEl && !mucAOpenBtn)
    ) {
      return;
    }
    const reqSeq = ++coverSheetActionSeq;
    try {
      const statusRes = await sendRuntimeRpc(MESSAGE_TYPES.GET_COVER_SHEET_STATUS, {
        nbDotDieuTriId: activePatientId,
      });
      if (reqSeq === coverSheetActionSeq) {
        if (statusRes?.ok && statusRes.data) {
          applyCoverSheetPayload(statusRes.data, { checked: true, partial: false });
          const display = getCoverSheetDisplayState({
            checked: true,
            signed: coverSheetSigned,
            allSigned: coverSheetAllSigned,
          });
          if (display.allSigned) {
            const label = coverSheetMucBData?.exists
              ? "Tờ bìa BA (P478) và Mục B (P116) đã được gán ký"
              : "Tờ bìa bệnh án đã được gán ký";
            const signerSuffix =
              display.requiredLevels >= 2 && coverSheetData?.level2SignerName
                ? `${coverSheetData.level1SignerName || statusRes.data.signerName || "Cấp 1"} · ${coverSheetData.level2SignerName}`
                : statusRes.data.signerName;
            renderCoverSheetStatus(
              "success",
              signerSuffix ? `${label} (${signerSuffix}).` : `${label}.`
            );
          } else if (
            display.requiredLevels >= 2 &&
            display.level1Signed &&
            !display.level2Signed
          ) {
            const mucBSuffix = coverSheetMucBData?.exists
              ? coverSheetMucBData.signed
                ? " — Mục B (P116) đã ký"
                : " — Mục B (P116) chưa ký"
              : "";
            renderCoverSheetStatus(
              "warning",
              `Tờ bìa BA (P478) đã ký Cấp 1, chờ ký Cấp 2 (Thủ trưởng đơn vị)${mucBSuffix}. Bấm để tiếp tục Cấp 2.`
            );
          } else if (coverSheetMucBData?.exists && coverSheetSigned !== Boolean(coverSheetMucBData.signed)) {
            renderCoverSheetStatus(
              "warning",
              coverSheetSigned
                ? "Tờ bìa BA (P478) đã ký — Mục B (P116) chưa được gán ký."
                : "Tờ bìa BA (P478) chưa gán ký — Mục B (P116) đã ký."
            );
          }
        } else if (isAuthFailureCode(statusRes?.code)) {
          markAuthDisconnected();
          renderCoverSheetStatus(
            "error",
            statusRes.message || "Phiên đăng nhập đã hết hạn. Vui lòng F5 tải lại trang HIS."
          );
        }
      }
    } catch {
      // Ignore transient initial status failures.
    }
  }

  async function hydrateReferralStatus() {
    if (
      !isInpatientPatientContext() ||
      !hasAuthToken ||
      !runtime?.sendMessage ||
      (!referralSignBtn &&
        !dischargeSignBtn &&
        !directorSignBtn &&
        !referralBadgeEl &&
        !patientAddressValueEl)
    ) {
      return;
    }
    const reqSeq = ++referralActionSeq;
    referralState = {
      ...referralState,
      failedForm: null,
    };
    try {
      const refStatusRes = await sendRuntimeRpc(MESSAGE_TYPES.GET_REFERRAL_STATUS, {
        nbDotDieuTriId: activePatientId,
        mode: activeDischargeMode,
      });
      if (reqSeq === referralActionSeq) {
        if (refStatusRes?.ok && refStatusRes.data) {
          applyReferralPayload(refStatusRes.data, { checked: true, failedForm: null });
          const mode = normalizeDischargeMode(activeDischargeMode);
          const display = getFourFormsDisplayState({ dischargeMode: mode });
          if (mode === DISCHARGE_MODES.RA_VIEN) {
            if (display.allFourSigned) {
              renderReferralStatus("success", "Đã gán ký đủ 4 tờ ra viện.");
            } else if (!referralState.forms?.P025?.exists) {
              renderReferralStatus(
                "warning",
                "Chưa có Đơn thuốc (P025) — kiểm tra lại xem đã kê đơn chưa (vẫn bấm gán ký các tờ khác được)."
              );
            } else if (display.signedFormsCount > 0) {
              renderReferralStatus(
                "info",
                `Đã kiểm tra 4 tờ ra viện (${display.headerBadgeText}).`
              );
            }
          } else if (display.allFourSigned) {
            renderReferralStatus(
              "success",
              refStatusRes.data.soPhieu
                ? `Đã gán ký đủ 4 tờ chuyển tuyến (${refStatusRes.data.soPhieu}).`
                : "Đã gán ký đủ 4 tờ chuyển tuyến."
            );
          } else if (!referralState.hasExistingReferral) {
            renderReferralStatus(
              "warning",
              "Chưa tạo Giấy chuyển tuyến (P054) trên HIS. Vui lòng tạo P054 trên HIS trước khi gán ký."
            );
          } else if (refStatusRes.data.signed) {
            renderReferralStatus(
              "warning",
              "P054 đã gán ký nhưng vẫn còn tờ chưa ký trong nhóm 4 tờ."
            );
          }
        } else if (isAuthFailureCode(refStatusRes?.code)) {
          markAuthDisconnected();
          renderReferralStatus(
            "error",
            refStatusRes.message || "Phiên đăng nhập đã hết hạn. Vui lòng F5 tải lại trang HIS."
          );
        }
      }
    } catch {
      // Ignore transient initial status failures.
    }
  }

  async function hydrateBackgroundPatientAddress() {
    if (
      cleanedUp ||
      !isInpatientPatientContext() ||
      !hasAuthToken ||
      patientAddress ||
      dischargeLazyLoaded ||
      !runtime?.sendMessage
    ) {
      return null;
    }
    const reqSeq = ++addressFetchSeq;
    try {
      const res = await sendRuntimeRpc(MESSAGE_TYPES.GET_PATIENT_ADDRESS, {
        nbDotDieuTriId: activePatientId,
      });
      if (reqSeq !== addressFetchSeq || cleanedUp) {
        return null;
      }
      const resolvedAddr = normalizeAddressText(res?.data?.patientAddress);
      if (!patientAddress && res?.ok && resolvedAddr) {
        patientAddress = resolvedAddr;
        syncPatientAddressUI();
      } else if (isAuthFailureCode(res?.code)) {
        markAuthDisconnected();
      }
      return res;
    } catch {
      return null;
    }
  }

  function hydrateTab2Content({ includeAddress = false } = {}) {
    if (p205QueueHeaderDirty || p205QueueListDirty) {
      const display = syncP205L2QueueUI({ renderList: p205QueueListDirty });
      if (p205BatchStatusDirty) {
        p205BatchStatusDirty = false;
        renderP205BatchSnapshotStatus({ display });
      }
      syncConsultationExtractUI();
    }
    const tasks = [];
    if (
      !p205SignedCacheLoaded &&
      (consultExtractBadgeEl || consultExtractSignBtn || hasP205L2QueueUiElements()) &&
      typeof storage?.get === "function"
    ) {
      tasks.push(hydrateP205SignedCache());
    }
    if (!p205QueueLazyLoaded && hasP205L2QueueUiElements() && runtime?.sendMessage) {
      p205QueueLazyLoaded = true;
      tasks.push(hydrateP205L2QueueState());
    }
    if (isInpatientPatientContext() && mucANgoaiKhoaInput) {
      tasks.push(hydrateMucADraft(activePatientId));
    }
    if ((activePatientId || activeConsultationId) && hasAuthToken && runtime?.sendMessage) {
      if (!isClinicConsultationRoute() && !preopLazyLoaded && hasPreopUiElements()) {
        tasks.push(hydratePreopState());
      }
      if (!consultationLazyLoaded && (consultExtractSignBtn || consultExtractBadgeEl)) {
        consultationLazyLoaded = true;
        tasks.push(checkConsultationStatus());
      }
      if (
        !isClinicConsultationRoute() &&
        !coverSheetChecked &&
        !mucAChecked &&
        !mucALoading &&
        (mucABadgeEl || mucAOpenBtn)
      ) {
        tasks.push(checkMucAStatus());
      }
      if (includeAddress && !isClinicConsultationRoute()) {
        void hydrateBackgroundPatientAddress();
      }
    }
    return tasks;
  }

  // Bidirectional active-tab-only hydration: avoid Tab 1 waterfall on Consultation routes.
  if (isConsultationTabActive()) {
    startupComplete = true;
    const tab2Tasks = hydrateTab2Content({ includeAddress: true });
    if (tab2Tasks.length > 0) {
      await Promise.allSettled(tab2Tasks);
    }
  } else {
    dischargeLazyLoaded = true;
    startupComplete = true;
    const tab1Tasks = [hydrateCoverSheetStatus(), hydrateReferralStatus()];
    if (hasDirectorL2QueueUiElements() && runtime?.sendMessage) {
      directorQueueLazyLoaded = true;
      tab1Tasks.push(hydrateDirectorL2QueueState());
    }
    await Promise.allSettled(tab1Tasks);
  }

  return getPopupApi();
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  initPopupApp();
}
