import { copyTextToClipboard } from "../content/clipboard.js";
import { formatCombinedSurgeryText } from "../content/floating-widget.js";
import {
  DEFAULT_DISCHARGE_SETTINGS,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  TEMPLATE_CASES,
} from "../shared/constants.js";
import {
  formatDoctorDisplay,
  normalizeDiagnosis,
  normalizeTemplateCase,
} from "../shared/discharge-domain.js";
import {
  loadDischargeSettings,
  observeDischargeSettings,
  updateDischargeSettings,
} from "../shared/discharge-settings.js";
import { extractPatientIdFromUrl } from "../shared/url-parser.js";

const SAVE_DEBOUNCE_MS = 200;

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

function setToggleGroupState(lungBtn, coBtn, selectedCase) {
  const isLung = normalizeTemplateCase(selectedCase) === TEMPLATE_CASES.LUNG;
  if (lungBtn) {
    lungBtn.setAttribute?.("aria-pressed", isLung ? "true" : "false");
    lungBtn.className = isLung ? "toggle-btn toggle-btn-active" : "toggle-btn";
  }
  if (coBtn) {
    coBtn.setAttribute?.("aria-pressed", isLung ? "false" : "true");
    coBtn.className = isLung ? "toggle-btn" : "toggle-btn toggle-btn-active";
  }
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
 * Filters staff directory options by code, name, or job title (case-insensitive).
 *
 * @param {Array<{ ma: string, ten: string, label: string, tenChucVu?: string | null }>} staffList
 * @param {string} query
 */
export function filterStaffOptions(staffList, query) {
  const list = Array.isArray(staffList) ? staffList : [];
  const q = typeof query === "string" ? query.trim().toLowerCase() : "";
  if (!q) {
    return list;
  }
  return list.filter((item) => {
    const haystack = `${item?.ma ?? ""} ${item?.ten ?? ""} ${item?.label ?? ""} ${item?.tenChucVu ?? ""}`.toLowerCase();
    return haystack.includes(q);
  });
}

/**
 * Initializes the MV3 toolbar popup (surgery quick-view, discharge autofill trigger,
 * quick `[Lưng | Cổ]` switch, and persistent Settings panel).
 *
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   nav?: Navigator,
 *   runtime?: typeof chrome.runtime,
 *   tabs?: typeof chrome.tabs,
 *   storage?: chrome.storage.StorageArea,
 *   storageOnChanged?: chrome.storage.StorageChangedEvent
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
} = {}) {
  const authStatusEl = doc.getElementById("auth-status");
  const patientIdEl = doc.getElementById("patient-id");
  const fetchBtn = doc.getElementById("fetch-btn");
  const openHisBtn = doc.getElementById("open-his-btn");
  const resultSection = doc.getElementById("result-section");

  const mainViewEl = doc.getElementById("main-view");
  const settingsToggleBtn = doc.getElementById("settings-toggle-btn");
  const settingsSection = doc.getElementById("settings-section");
  const settingsBackBtn = doc.getElementById("settings-back-btn");

  const caseLungBtn = doc.getElementById("case-lung-btn");
  const caseCoBtn = doc.getElementById("case-co-btn");
  const autofillBtn = doc.getElementById("autofill-btn");
  const autofillStatusEl = doc.getElementById("autofill-status");

  const settingCaseLungBtn = doc.getElementById("setting-case-lung");
  const settingCaseCoBtn = doc.getElementById("setting-case-co");
  const settingDoctorCurrentEl = doc.getElementById("setting-doctor-current");
  const doctorSearchInput = doc.getElementById("doctor-search-input");
  const doctorSelect = doc.getElementById("doctor-select");
  const reloadStaffBtn = doc.getElementById("reload-staff-btn");
  const staffStatusEl = doc.getElementById("staff-status");
  const doctorCodeInput = doc.getElementById("doctor-code-input");
  const doctorNameInput = doc.getElementById("doctor-name-input");
  const saveDoctorManualBtn = doc.getElementById("save-doctor-manual-btn");
  const settingsSaveStatusEl = doc.getElementById("settings-save-status");

  let activePatientId = null;
  let activeTabId = null;
  let isLoading = false;
  let isAutofilling = false;
  let hasAuthToken = false;
  let currentSurgeryData = null;
  let lastFetchError = null;
  let savedSettings = { ...DEFAULT_DISCHARGE_SETTINGS };
  let activeTemplateCase = savedSettings.templateCase;
  let staffCatalog = [];
  let saveTimer = null;

  function markAuthDisconnected() {
    hasAuthToken = false;
    if (authStatusEl) {
      authStatusEl.textContent = "Chưa có token — hãy F5 trang HIS";
      authStatusEl.className = "badge badge-warn";
    }
  }

  function renderAutofillStatus(type, message, details = []) {
    if (!autofillStatusEl) {
      return;
    }
    if (!message) {
      autofillStatusEl.hidden = true;
      clearElement(autofillStatusEl);
      return;
    }
    const typeClassMap = {
      info: "status-info",
      success: "status-success",
      warning: "status-warning",
      error: "status-error",
    };
    autofillStatusEl.hidden = false;
    clearElement(autofillStatusEl);
    const box = createEl(doc, "div", `status-box ${typeClassMap[type] ?? "status-info"}`);
    box.appendChild(createEl(doc, "div", null, String(message)));
    if (Array.isArray(details) && details.length > 0) {
      const ul = createEl(doc, "ul", "status-details");
      for (const detail of details) {
        ul.appendChild(createEl(doc, "li", null, String(detail)));
      }
      box.appendChild(ul);
    }
    autofillStatusEl.appendChild(box);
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

  function renderDoctorSelectOptions() {
    if (!doctorSelect) {
      return;
    }
    clearElement(doctorSelect);

    const query = doctorSearchInput?.value ?? "";
    const filtered = filterStaffOptions(staffCatalog, query);
    const optionsToRender = [...filtered];

    // Ensure currently saved doctor always remains visible & selectable even if not in filtered catalog.
    if (
      savedSettings.doctorCode &&
      !optionsToRender.some((item) => item.ma === savedSettings.doctorCode)
    ) {
      optionsToRender.unshift({
        ma: savedSettings.doctorCode,
        ten: savedSettings.doctorName,
        label: formatDoctorDisplay(savedSettings.doctorCode, savedSettings.doctorName),
      });
    }

    if (optionsToRender.length === 0) {
      const emptyOpt = createEl(doc, "option", null, "Không tìm thấy bác sĩ phù hợp");
      emptyOpt.value = "";
      emptyOpt.disabled = true;
      doctorSelect.appendChild(emptyOpt);
      return;
    }

    for (const staff of optionsToRender) {
      const opt = createEl(doc, "option", null, staff.label);
      opt.value = staff.ma;
      if (staff.ma === savedSettings.doctorCode) {
        opt.selected = true;
      }
      doctorSelect.appendChild(opt);
    }
    doctorSelect.value = savedSettings.doctorCode;
  }

  function syncSettingsUI(settings) {
    savedSettings = settings;
    activeTemplateCase = settings.templateCase;
    setToggleGroupState(caseLungBtn, caseCoBtn, activeTemplateCase);
    setToggleGroupState(settingCaseLungBtn, settingCaseCoBtn, settings.templateCase);

    if (settingDoctorCurrentEl) {
      settingDoctorCurrentEl.textContent = formatDoctorDisplay(
        settings.doctorCode,
        settings.doctorName
      );
    }
    if (doctorCodeInput) {
      doctorCodeInput.value = settings.doctorCode;
    }
    if (doctorNameInput) {
      doctorNameInput.value = settings.doctorName;
    }
    renderDoctorSelectOptions();
  }

  function setSettingsOpen(open) {
    if (!settingsSection || !mainViewEl) {
      return;
    }
    settingsSection.hidden = !open;
    mainViewEl.hidden = open;
    settingsToggleBtn?.setAttribute?.("aria-pressed", open ? "true" : "false");
  }

  async function persistSettingsPatch(patch, immediate = false) {
    const runSave = async () => {
      const res = await updateDischargeSettings(patch, { storage, runtime });
      if (res.ok) {
        syncSettingsUI(res.settings);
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

  async function loadStaffDirectory() {
    if (!staffStatusEl && !doctorSelect) {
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
      const res = await runtime.sendMessage({
        type: MESSAGE_TYPES.GET_STAFF_DIRECTORY,
      });
      if (res?.ok && Array.isArray(res.data)) {
        staffCatalog = res.data;
        renderDoctorSelectOptions();
        if (staffStatusEl) {
          staffStatusEl.textContent = `Đã tải ${staffCatalog.length} nhân viên từ HIS.`;
        }
      } else {
        if (res?.code === "NO_TOKEN" || res?.code === "UNAUTHORIZED") {
          markAuthDisconnected();
        }
        if (staffStatusEl) {
          if (res?.code === "UNAUTHORIZED") {
            staffStatusEl.textContent =
              "Phiên đăng nhập đã hết hạn — hãy F5 trang HIS hoặc nhập mã bác sĩ thủ công.";
          } else if (res?.code === "NO_TOKEN") {
            staffStatusEl.textContent = "Chưa kết nối HIS — có thể nhập mã bác sĩ thủ công.";
          } else {
            staffStatusEl.textContent = res?.message || "Không tải được danh sách bác sĩ.";
          }
        }
        renderDoctorSelectOptions();
      }
    } catch {
      if (staffStatusEl) {
        staffStatusEl.textContent = "Không tải được danh sách bác sĩ — dùng nhập thủ công.";
      }
      renderDoctorSelectOptions();
    }
  }

  function renderError(message) {
    resultSection.hidden = false;
    clearElement(resultSection);
    resultSection.appendChild(
      createEl(doc, "div", "status-box status-error", message || "Không thể tải dữ liệu.")
    );
  }

  function renderResult(data) {
    currentSurgeryData = data ?? null;
    resultSection.hidden = false;
    clearElement(resultSection);

    const hasDiagnosis = Boolean(normalizeDiagnosis(data?.chanDoan));
    const diagGroup = createEl(doc, "div", "field-group");
    const diagHeader = createEl(doc, "div", "field-header");
    diagHeader.appendChild(createEl(doc, "span", "field-label", "Chẩn đoán sau phẫu thuật"));
    const copyDiagBtn = createEl(doc, "button", "copy-btn", "Copy");
    copyDiagBtn.type = "button";
    copyDiagBtn.disabled = !hasDiagnosis;
    copyDiagBtn.addEventListener("click", () => {
      if (data?.chanDoan) {
        copyTextToClipboard(String(data.chanDoan), { doc, nav, win });
      }
    });
    diagHeader.appendChild(copyDiagBtn);
    diagGroup.appendChild(diagHeader);
    diagGroup.appendChild(
      createEl(
        doc,
        "div",
        hasDiagnosis ? "field-value" : "field-value field-muted",
        hasDiagnosis
          ? String(data.chanDoan)
          : "Chưa có XML chữ ký (chỉ lấy được tên phẫu thuật)"
      )
    );
    resultSection.appendChild(diagGroup);

    const serviceText = data?.tenDichVu ? String(data.tenDichVu) : "";
    const svcGroup = createEl(doc, "div", "field-group");
    const svcHeader = createEl(doc, "div", "field-header");
    svcHeader.appendChild(createEl(doc, "span", "field-label", "Tên phẫu thuật"));
    const copySvcBtn = createEl(doc, "button", "copy-btn", "Copy");
    copySvcBtn.type = "button";
    copySvcBtn.disabled = !serviceText;
    copySvcBtn.addEventListener("click", () => {
      if (serviceText) {
        copyTextToClipboard(serviceText, { doc, nav, win });
      }
    });
    svcHeader.appendChild(copySvcBtn);
    svcGroup.appendChild(svcHeader);
    svcGroup.appendChild(
      createEl(
        doc,
        "div",
        serviceText ? "field-value" : "field-value field-muted",
        serviceText || "Không có tên phẫu thuật"
      )
    );
    resultSection.appendChild(svcGroup);

    const copyAllBtn = createEl(doc, "button", "btn btn-primary", "Copy cả 2");
    copyAllBtn.type = "button";
    copyAllBtn.addEventListener("click", () => {
      copyTextToClipboard(formatCombinedSurgeryText(data), { doc, nav, win });
    });
    resultSection.appendChild(copyAllBtn);

    if (!hasDiagnosis) {
      resultSection.appendChild(
        createEl(
          doc,
          "div",
          "status-box status-warning",
          "Thiếu Chẩn đoán sau phẫu thuật (phiếu phẫu thuật chưa có XML chữ ký). Không thể điền thông tin ra viện."
        )
      );
    }
  }

  async function fetchCurrentSurgery() {
    if (!activePatientId || isLoading || !runtime?.sendMessage) {
      return null;
    }
    isLoading = true;
    lastFetchError = null;
    fetchBtn.disabled = true;
    resultSection.hidden = false;
    clearElement(resultSection);
    resultSection.appendChild(
      createEl(doc, "div", "status-box status-loading", "Đang tải phiếu phẫu thuật...")
    );

    try {
      const response = await runtime.sendMessage({
        type: MESSAGE_TYPES.GET_LATEST_SURGERY,
        nbDotDieuTriId: activePatientId,
      });
      if (response?.ok && response.data) {
        lastFetchError = null;
        renderResult(response.data);
        return response.data;
      }
      currentSurgeryData = null;
      if (response?.code === "NO_TOKEN" || response?.code === "UNAUTHORIZED") {
        markAuthDisconnected();
      }
      lastFetchError = response?.message || "Không thể tải phiếu phẫu thuật.";
      renderError(lastFetchError);
      return null;
    } catch (error) {
      currentSurgeryData = null;
      lastFetchError = /Extension context invalidated/i.test(error?.message || "")
        ? "Extension vừa được cập nhật. Vui lòng F5 tải lại trang HIS."
        : error?.message || "Lỗi giao tiếp với Service Worker.";
      renderError(lastFetchError);
      return null;
    } finally {
      isLoading = false;
      fetchBtn.disabled = !activePatientId;
    }
  }

  openHisBtn.addEventListener("click", () => {
    if (tabs?.create) {
      Promise.resolve(tabs.create({ url: HIS_WEB_ORIGIN })).catch(() => {});
    }
  });

  fetchBtn.addEventListener("click", () => {
    fetchCurrentSurgery();
  });

  caseLungBtn?.addEventListener("click", () => {
    activeTemplateCase = TEMPLATE_CASES.LUNG;
    setToggleGroupState(caseLungBtn, caseCoBtn, activeTemplateCase);
  });

  caseCoBtn?.addEventListener("click", () => {
    activeTemplateCase = TEMPLATE_CASES.CO;
    setToggleGroupState(caseLungBtn, caseCoBtn, activeTemplateCase);
  });

  autofillBtn?.addEventListener("click", async () => {
    if (!activePatientId || isAutofilling) {
      return;
    }

    isAutofilling = true;
    autofillBtn.disabled = true;
    renderAutofillStatus("info", "Đang chuẩn bị dữ liệu ra viện...");

    try {
      let data = currentSurgeryData;
      if (!data) {
        data = await fetchCurrentSurgery();
      }
      if (!data) {
        renderAutofillStatus(
          "error",
          lastFetchError || "Không thể lấy dữ liệu phẫu thuật để điền thông tin ra viện."
        );
        return;
      }
      if (!normalizeDiagnosis(data.chanDoan)) {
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
      autofillBtn.disabled = !activePatientId;
    }
  });

  // Settings panel listeners
  settingsToggleBtn?.addEventListener("click", () => {
    const isCurrentlyHidden = Boolean(settingsSection?.hidden);
    setSettingsOpen(isCurrentlyHidden);
    if (isCurrentlyHidden && hasAuthToken && staffCatalog.length === 0) {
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

  doctorSearchInput?.addEventListener("input", () => {
    renderDoctorSelectOptions();
  });

  doctorSelect?.addEventListener("change", () => {
    const selectedCode = String(doctorSelect.value ?? "").trim();
    if (!selectedCode) {
      return;
    }
    const matched = staffCatalog.find((item) => item.ma === selectedCode);
    const nextName =
      matched?.ten ??
      (selectedCode === savedSettings.doctorCode ? savedSettings.doctorName : "");
    persistSettingsPatch({ doctorCode: selectedCode, doctorName: nextName }, true);
  });

  reloadStaffBtn?.addEventListener("click", () => {
    loadStaffDirectory();
  });

  saveDoctorManualBtn?.addEventListener("click", () => {
    const doctorCode = String(doctorCodeInput?.value ?? "").trim();
    const doctorName = String(doctorNameInput?.value ?? "").trim();
    persistSettingsPatch({ doctorCode, doctorName }, true);
  });

  // Load persisted discharge settings and keep synced via chrome.storage.onChanged
  const loadedSettings = await loadDischargeSettings({ storage, runtime });
  syncSettingsUI(loadedSettings);

  const stopObservingSettings = observeDischargeSettings(
    (nextSettings) => {
      syncSettingsUI(nextSettings);
    },
    { storageOnChanged, runtime }
  );

  win?.addEventListener?.("unload", () => {
    stopObservingSettings();
  });

  // Load auth status from Service Worker
  try {
    if (runtime?.sendMessage) {
      const auth = await runtime.sendMessage({ type: MESSAGE_TYPES.GET_AUTH_STATUS });
      if (auth?.ok && auth.hasToken) {
        hasAuthToken = true;
        authStatusEl.textContent = "Đã kết nối HIS";
        authStatusEl.className = "badge badge-ok";
      } else {
        hasAuthToken = false;
        authStatusEl.textContent = "Chưa có token — hãy F5 trang HIS";
        authStatusEl.className = "badge badge-warn";
      }
    }
  } catch {
    hasAuthToken = false;
    authStatusEl.textContent = "Không thể kiểm tra trạng thái";
    authStatusEl.className = "badge badge-warn";
  }

  if (hasAuthToken && (doctorSelect || staffStatusEl)) {
    await loadStaffDirectory();
  } else if (staffStatusEl) {
    staffStatusEl.textContent = "Chưa kết nối HIS — có thể nhập mã bác sĩ thủ công.";
  }

  // Inspect active tab via activeTab permission
  try {
    if (tabs?.query) {
      const queried = await tabs.query({ active: true, currentWindow: true });
      const activeTab = queried?.[0] ?? null;
      const activeUrl = activeTab?.url ?? "";
      activeTabId = activeTab?.id ?? null;
      activePatientId = extractPatientIdFromUrl(activeUrl);
    }
  } catch {
    activeTabId = null;
    activePatientId = null;
  }

  if (activePatientId) {
    patientIdEl.textContent = activePatientId;
    fetchBtn.disabled = false;
    if (autofillBtn) {
      autofillBtn.disabled = false;
    }
  } else {
    patientIdEl.textContent = "Chưa mở trang bệnh nhân";
    fetchBtn.disabled = true;
    if (autofillBtn) {
      autofillBtn.disabled = true;
    }
  }
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  initPopupApp();
}
