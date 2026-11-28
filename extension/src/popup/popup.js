import { copyTextToClipboard } from "../content/clipboard.js";
import { formatCombinedSurgeryText } from "../content/floating-widget.js";
import {
  DEFAULT_DISCHARGE_SETTINGS,
  DISCHARGE_MODES,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  TEMPLATE_CASES,
} from "../shared/constants.js";
import { buildCoverSheetEditorUrl } from "../shared/cover-sheet-domain.js";
import {
  formatDoctorDisplay,
  normalizeDiagnosis,
  normalizeDischargeMode,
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
  const patientNameEl = doc.getElementById("patient-name");
  const patientPanelEl = doc.getElementById("patient-panel");
  const noPatientHintEl = doc.getElementById("no-patient-hint");
  const referralSectionEl = doc.getElementById("referral-section");
  const signConfirmEl = doc.getElementById("sign-confirm");
  const signConfirmTitleEl = doc.getElementById("sign-confirm-title");
  const signConfirmDetailsEl = doc.getElementById("sign-confirm-details");
  const signConfirmYesBtn = doc.getElementById("sign-confirm-yes");
  const signConfirmNoBtn = doc.getElementById("sign-confirm-no");
  const fetchBtn = doc.getElementById("fetch-btn");
  const openHisBtn = doc.getElementById("open-his-btn");
  const resultSection = doc.getElementById("result-section");

  const mainViewEl = doc.getElementById("main-view");
  const settingsToggleBtn = doc.getElementById("settings-toggle-btn");
  const settingsSection = doc.getElementById("settings-section");
  const settingsBackBtn = doc.getElementById("settings-back-btn");

  const caseLungBtn = doc.getElementById("case-lung-btn");
  const caseCoBtn = doc.getElementById("case-co-btn");
  const modeRaVienBtn = doc.getElementById("mode-ravien-btn");
  const modeChuyenTuyenBtn = doc.getElementById("mode-chuyentuyen-btn");
  const autofillBtn = doc.getElementById("autofill-btn");
  const autofillStatusEl = doc.getElementById("autofill-status");

  const patientAddressValueEl = doc.getElementById("patient-address-value");
  const copyAddressBtn = doc.getElementById("copy-address-btn");

  const coverSheetBadgeEl = doc.getElementById("cover-sheet-badge");
  const coverSheetSignerEl = doc.getElementById("cover-sheet-signer");
  const coverSheetSignBtn = doc.getElementById("cover-sheet-sign-btn");
  const coverSheetOpenBtn = doc.getElementById("cover-sheet-open-btn");
  const coverSheetStatusEl = doc.getElementById("cover-sheet-status");

  const referralBadgeEl = doc.getElementById("referral-badge");
  const referralInfoEl = doc.getElementById("referral-info");
  const referralSignBtn = doc.getElementById("referral-sign-btn");
  const referralStatusEl = doc.getElementById("referral-status");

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
  let isCoverSheetBusy = false;
  let coverSheetChecked = false;
  let coverSheetSigned = false;
  let coverSheetSignerName = null;
  let currentSigner = null;
  let coverSheetEditorUrl = null;
  let coverSheetActionSeq = 0;
  let patientAddress = null;
  let patientName = null;
  let pendingSign = null; // null | "cover" | "referral"
  let isReferralBusy = false;
  let referralChecked = false;
  let referralHasExisting = false;
  let referralSigned = false;
  let referralSoPhieu = null;
  let referralHospitalName = null;
  let referralSignerName = null;
  let referralActionSeq = 0;
  let hasAuthToken = false;
  let currentSurgeryData = null;
  let lastFetchError = null;
  let savedSettings = { ...DEFAULT_DISCHARGE_SETTINGS };
  let activeTemplateCase = savedSettings.templateCase;
  let activeDischargeMode = DISCHARGE_MODES.RA_VIEN;
  let staffCatalog = [];
  let saveTimer = null;

  function syncCoverSheetUI() {
    if (coverSheetBadgeEl) {
      if (coverSheetSigned) {
        coverSheetBadgeEl.textContent = "Đã gán ký";
        coverSheetBadgeEl.className = "badge badge-ok";
      } else if (coverSheetChecked) {
        coverSheetBadgeEl.textContent = "Chưa gán ký";
        coverSheetBadgeEl.className = "badge badge-warn";
      } else {
        coverSheetBadgeEl.textContent = "Chưa kiểm tra";
        coverSheetBadgeEl.className = "badge badge-muted";
      }
    }

    if (coverSheetSignerEl) {
      const displaySigner =
        coverSheetSigned && coverSheetSignerName
          ? coverSheetSignerName
          : currentSigner?.displayLabel || "Chưa xác định";
      coverSheetSignerEl.textContent = `Người ký: ${displaySigner}`;
    }

    const hasPatient = Boolean(activePatientId);
    if (coverSheetSignBtn) {
      coverSheetSignBtn.disabled = !hasPatient || isCoverSheetBusy || coverSheetSigned;
      if (isCoverSheetBusy) {
        coverSheetSignBtn.textContent = "Đang gán ký...";
      } else if (coverSheetSigned) {
        coverSheetSignBtn.textContent = "Đã gán ký";
      } else {
        coverSheetSignBtn.textContent = "Gán ký Tờ bìa BA";
      }
    }

    if (coverSheetOpenBtn) {
      coverSheetOpenBtn.disabled = !hasPatient;
    }
  }

  function applyCoverSheetPayload(payload, { checked = true } = {}) {
    if (!payload || typeof payload !== "object") {
      return;
    }
    if (typeof payload.patientName === "string" && payload.patientName.trim() !== "") {
      setPatientName(payload.patientName);
    }
    coverSheetChecked = checked;
    coverSheetSigned = Boolean(payload.signed);
    coverSheetSignerName = payload.signerName ?? null;
    if (payload.currentSigner) {
      currentSigner = payload.currentSigner;
    }
    if (payload.editorUrl) {
      coverSheetEditorUrl = payload.editorUrl;
    }
    syncCoverSheetUI();
  }

  function setPatientName(name) {
    const normalized = typeof name === "string" ? name.replace(/[\s\u00a0]+/g, " ").trim() : "";
    patientName = normalized || null;
    if (patientNameEl) {
      patientNameEl.textContent = patientName ? `BN: ${patientName}` : "BN: chưa tải tên";
      patientNameEl.className = patientName
        ? "patient-identity-name"
        : "patient-identity-name field-muted";
    }
    if (pendingSign) {
      renderSignConfirm();
    }
  }

  function isSignAvailable(kind) {
    if (!activePatientId || !runtime?.sendMessage) {
      return false;
    }
    return kind === "cover"
      ? !isCoverSheetBusy && !coverSheetSigned
      : !isReferralBusy && !referralSigned;
  }

  function renderSignConfirm() {
    if (!signConfirmEl) {
      return;
    }
    if (!pendingSign) {
      signConfirmEl.hidden = true;
      clearElement(signConfirmDetailsEl);
      return;
    }
    const isCover = pendingSign === "cover";
    if (signConfirmTitleEl) {
      signConfirmTitleEl.textContent = isCover
        ? "Xác nhận gán ký Tờ bìa bệnh án?"
        : "Xác nhận tạo & ký Giấy chuyển tuyến?";
    }
    if (signConfirmYesBtn) {
      signConfirmYesBtn.textContent = isCover ? "Xác nhận ký" : "Xác nhận tạo & ký";
    }
    if (signConfirmDetailsEl) {
      clearElement(signConfirmDetailsEl);
      const rows = [
        ["Bệnh nhân", patientName || "Chưa tải tên — kiểm tra trên trang HIS"],
        ["Mã đợt ĐT", activePatientId || "—"],
        ["Phiếu", isCover ? "Tờ bìa bệnh án (P478)" : "Giấy chuyển tuyến (P054)"],
        [
          "Người ký",
          isCover
            ? currentSigner?.displayLabel || "Tài khoản HIS đang đăng nhập"
            : referralSignerName || "Theo cài đặt (KCV 2202)",
        ],
      ];
      for (const [label, value] of rows) {
        signConfirmDetailsEl.appendChild(createEl(doc, "dt", null, label));
        signConfirmDetailsEl.appendChild(createEl(doc, "dd", null, String(value)));
      }
    }
    signConfirmEl.hidden = false;
    // Safest default for keyboard users: an accidental Enter cancels instead of signing.
    signConfirmNoBtn?.focus?.();
  }

  function requestSign(kind) {
    if (!isSignAvailable(kind)) {
      return;
    }
    // Without the confirmation markup (older popup.html), fall back to signing directly.
    if (!signConfirmEl) {
      if (kind === "cover") {
        runCoverSheetSign();
      } else {
        runReferralSign();
      }
      return;
    }
    pendingSign = kind;
    renderSignConfirm();
  }

  function cancelPendingSign({ restoreFocus = true } = {}) {
    if (!pendingSign) {
      return;
    }
    const kind = pendingSign;
    pendingSign = null;
    renderSignConfirm();
    if (restoreFocus) {
      (kind === "cover" ? coverSheetSignBtn : referralSignBtn)?.focus?.();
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

  // Referral (P054) only matters in "Chuyển tuyến" mode, unless a slip already exists for
  // this patient or an action is in flight — then it stays visible so status is never hidden.
  function syncReferralVisibility() {
    if (!referralSectionEl) {
      return;
    }
    const isChuyenTuyen =
      normalizeDischargeMode(activeDischargeMode) === DISCHARGE_MODES.CHUYEN_TUYEN;
    referralSectionEl.hidden = !(
      isChuyenTuyen ||
      referralHasExisting ||
      referralSigned ||
      isReferralBusy ||
      pendingSign === "referral"
    );
  }

  function syncDischargeModeUI() {
    setModeToggleState(modeRaVienBtn, modeChuyenTuyenBtn, activeDischargeMode);
    if (autofillBtn && !isAutofilling) {
      autofillBtn.textContent =
        normalizeDischargeMode(activeDischargeMode) === DISCHARGE_MODES.CHUYEN_TUYEN
          ? "Điền thông tin ra viện (chuyển tuyến)"
          : "Điền thông tin ra viện";
    }
    syncReferralVisibility();
  }

  function syncPatientPanelVisibility() {
    const hasPatient = Boolean(activePatientId);
    if (patientPanelEl) {
      patientPanelEl.hidden = !hasPatient;
    }
    if (noPatientHintEl) {
      noPatientHintEl.hidden = hasPatient;
    }
  }

  function syncReferralUI() {
    syncReferralVisibility();
    if (referralBadgeEl) {
      if (referralSigned) {
        referralBadgeEl.textContent = "Đã gán ký";
        referralBadgeEl.className = "badge badge-ok";
      } else if (referralChecked && referralHasExisting) {
        referralBadgeEl.textContent = "Đã tạo - Chưa ký";
        referralBadgeEl.className = "badge badge-warn";
      } else if (referralChecked) {
        referralBadgeEl.textContent = "Chưa tạo";
        referralBadgeEl.className = "badge badge-muted";
      } else {
        referralBadgeEl.textContent = "Chưa kiểm tra";
        referralBadgeEl.className = "badge badge-muted";
      }
    }

    if (referralInfoEl) {
      clearElement(referralInfoEl);
      const hasDetails = Boolean(
        referralHasExisting || referralSoPhieu || referralHospitalName || referralSignerName
      );
      if (hasDetails) {
        referralInfoEl.appendChild(
          createEl(doc, "div", null, `Số phiếu: ${referralSoPhieu || "Chưa có"}`)
        );
        referralInfoEl.appendChild(
          createEl(doc, "div", null, `Viện chuyển đến: ${referralHospitalName || "Chưa có"}`)
        );
        referralInfoEl.appendChild(
          createEl(
            doc,
            "div",
            null,
            `Người ký KCV: ${referralSignerName || "Theo cài đặt (KCV 2202)"}`
          )
        );
      } else {
        referralInfoEl.textContent = "Chưa có thông tin giấy chuyển tuyến";
      }
    }

    const hasPatient = Boolean(activePatientId);
    if (referralSignBtn) {
      referralSignBtn.disabled = !hasPatient || isReferralBusy || referralSigned;
      if (isReferralBusy) {
        referralSignBtn.textContent = "Đang tạo & ký...";
      } else if (referralSigned) {
        referralSignBtn.textContent = "Đã gán ký";
      } else {
        referralSignBtn.textContent = "Tạo & Ký Giấy chuyển tuyến";
      }
    }
  }

  function applyReferralPayload(payload, { checked = true } = {}) {
    if (!payload || typeof payload !== "object") {
      return;
    }
    if (typeof payload.patientName === "string" && payload.patientName.trim() !== "") {
      setPatientName(payload.patientName);
    }
    if (typeof payload.patientAddress === "string" && payload.patientAddress.trim() !== "") {
      patientAddress = payload.patientAddress.replace(/[\s\u00a0]+/g, " ").trim();
      syncPatientAddressUI();
    }
    referralChecked = checked;
    referralHasExisting = Boolean(payload.hasExistingReferral || payload.signed);
    referralSigned = Boolean(payload.signed);
    referralSoPhieu = payload.soPhieu ?? null;
    referralHospitalName = payload.hospitalName ?? null;
    referralSignerName =
      payload.signerName ??
      payload.assignedSigner?.ten ??
      payload.assignedSigner?.display ??
      null;
    syncReferralUI();
  }

  function markAuthDisconnected() {
    hasAuthToken = false;
    currentSigner = null;
    if (authStatusEl) {
      authStatusEl.textContent = "Chưa có token — hãy F5 trang HIS";
      authStatusEl.className = "badge badge-warn";
    }
    syncCoverSheetUI();
    syncReferralUI();
    syncPatientAddressUI();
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

  function renderReferralStatus(type, message) {
    renderStatusBox(referralStatusEl, type, message);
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

  async function loadStaffDirectory({ forceRefresh = false } = {}) {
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
        ...(forceRefresh ? { forceRefresh: true } : {}),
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

  modeRaVienBtn?.addEventListener("click", () => {
    activeDischargeMode = DISCHARGE_MODES.RA_VIEN;
    syncDischargeModeUI();
  });

  modeChuyenTuyenBtn?.addEventListener("click", () => {
    activeDischargeMode = DISCHARGE_MODES.CHUYEN_TUYEN;
    syncDischargeModeUI();
  });

  copyAddressBtn?.addEventListener("click", () => {
    if (!patientAddress || !activePatientId) {
      return;
    }
    copyTextToClipboard(patientAddress, { doc, nav, win });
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
      autofillBtn.disabled = !activePatientId;
    }
  });

  coverSheetOpenBtn?.addEventListener("click", () => {
    if (!activePatientId || !tabs?.create) {
      return;
    }
    const targetUrl = coverSheetEditorUrl || buildCoverSheetEditorUrl(activePatientId);
    Promise.resolve(tabs.create({ url: targetUrl })).catch(() => {});
  });

  coverSheetSignBtn?.addEventListener("click", () => {
    requestSign("cover");
  });

  referralSignBtn?.addEventListener("click", () => {
    requestSign("referral");
  });

  signConfirmYesBtn?.addEventListener("click", () => {
    const kind = pendingSign;
    cancelPendingSign({ restoreFocus: false });
    if (kind === "cover") {
      runCoverSheetSign();
    } else if (kind === "referral") {
      runReferralSign();
    }
  });

  signConfirmNoBtn?.addEventListener("click", () => {
    cancelPendingSign();
  });

  doc.addEventListener?.("keydown", (event) => {
    if (event?.key === "Escape" && pendingSign) {
      event.preventDefault?.();
      cancelPendingSign();
    }
  });

  async function runCoverSheetSign() {
    if (!isSignAvailable("cover")) {
      return;
    }

    const reqSeq = ++coverSheetActionSeq;
    isCoverSheetBusy = true;
    syncCoverSheetUI();
    renderCoverSheetStatus("info", "Đang gán ký Tờ bìa bệnh án...");

    try {
      const response = await runtime.sendMessage({
        type: MESSAGE_TYPES.ASSIGN_COVER_SHEET_SIGNER,
        nbDotDieuTriId: activePatientId,
      });

      if (reqSeq !== coverSheetActionSeq) {
        return;
      }

      if (response?.ok) {
        const data = response.data ?? {};
        applyCoverSheetPayload({ ...data, signed: true }, { checked: true });
        if (response.status === "already_signed") {
          renderCoverSheetStatus(
            "info",
            response.message || "Tờ bìa bệnh án đã được gán ký trước đó."
          );
        } else {
          renderCoverSheetStatus(
            "success",
            response.message || "Đã gán ký Tờ bìa bệnh án thành công."
          );
        }
        return;
      }

      if (response?.code === "NO_TOKEN" || response?.code === "UNAUTHORIZED") {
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
      const errMessage = /Extension context invalidated/i.test(error?.message || "")
        ? "Extension vừa được cập nhật. Vui lòng F5 tải lại trang HIS."
        : error?.message || "Lỗi giao tiếp với Service Worker.";
      renderCoverSheetStatus("error", errMessage);
    } finally {
      if (reqSeq === coverSheetActionSeq) {
        isCoverSheetBusy = false;
        syncCoverSheetUI();
      }
    }
  }

  async function runReferralSign() {
    if (!isSignAvailable("referral")) {
      return;
    }

    const reqSeq = ++referralActionSeq;
    isReferralBusy = true;
    syncReferralUI();
    renderReferralStatus("info", "Đang tạo & gán ký Giấy chuyển tuyến...");

    try {
      const response = await runtime.sendMessage({
        type: MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL,
        nbDotDieuTriId: activePatientId,
        templateCase: activeTemplateCase,
        ...(currentSurgeryData ? { surgeryData: currentSurgeryData } : {}),
      });

      if (reqSeq !== referralActionSeq) {
        return;
      }

      if (response?.ok) {
        const data = response.data ?? {};
        applyReferralPayload({ ...data, hasExistingReferral: true, signed: true }, { checked: true });
        if (response.status === "already_signed") {
          renderReferralStatus(
            "info",
            response.message || "Giấy chuyển tuyến đã được gán ký trước đó."
          );
        } else {
          renderReferralStatus(
            "success",
            response.message || "Đã tạo & gán ký Giấy chuyển tuyến thành công."
          );
        }
        return;
      }

      if (typeof response?.patientAddress === "string" && response.patientAddress.trim() !== "") {
        patientAddress = response.patientAddress.replace(/[\s\u00a0]+/g, " ").trim();
        syncPatientAddressUI();
      }
      if (response?.code === "NO_TOKEN" || response?.code === "UNAUTHORIZED") {
        markAuthDisconnected();
      }
      const errMessage = appendReconnectGuidance(
        response?.message || "Không thể tạo & gán ký Giấy chuyển tuyến.",
        response?.code
      );
      renderReferralStatus("error", errMessage);
    } catch (error) {
      if (reqSeq !== referralActionSeq) {
        return;
      }
      const errMessage = /Extension context invalidated/i.test(error?.message || "")
        ? "Extension vừa được cập nhật. Vui lòng F5 tải lại trang HIS."
        : error?.message || "Lỗi giao tiếp với Service Worker.";
      renderReferralStatus("error", errMessage);
    } finally {
      if (reqSeq === referralActionSeq) {
        isReferralBusy = false;
        syncReferralUI();
      }
    }
  }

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
    loadStaffDirectory({ forceRefresh: true });
  });

  saveDoctorManualBtn?.addEventListener("click", () => {
    const doctorCode = String(doctorCodeInput?.value ?? "").trim();
    const doctorName = String(doctorNameInput?.value ?? "").trim();
    persistSettingsPatch({ doctorCode, doctorName }, true);
  });

  // Kick off independent startup reads (auth status + active tab) in parallel with settings
  // hydration so the popup never waits on them one after another.
  const authStatusPromise = runtime?.sendMessage
    ? Promise.resolve()
        .then(() => runtime.sendMessage({ type: MESSAGE_TYPES.GET_AUTH_STATUS }))
        .then(
          (auth) => ({ auth }),
          () => ({ failed: true })
        )
    : Promise.resolve(null);
  const activeTabPromise = tabs?.query
    ? Promise.resolve()
        .then(() => tabs.query({ active: true, currentWindow: true }))
        .then(
          (queried) => queried?.[0] ?? null,
          () => null
        )
    : Promise.resolve(null);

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

  const [authResult, activeTab] = await Promise.all([authStatusPromise, activeTabPromise]);

  // Apply auth status from Service Worker
  if (authResult?.failed) {
    hasAuthToken = false;
    currentSigner = null;
    authStatusEl.textContent = "Không thể kiểm tra trạng thái";
    authStatusEl.className = "badge badge-warn";
  } else if (authResult) {
    const auth = authResult.auth;
    if (auth?.ok && auth.hasToken && !auth.signer?.isExpired) {
      hasAuthToken = true;
      currentSigner = auth.signer ?? null;
      authStatusEl.textContent = "Đã kết nối HIS";
      authStatusEl.className = "badge badge-ok";
    } else {
      hasAuthToken = false;
      currentSigner = null;
      authStatusEl.textContent = "Chưa có token — hãy F5 trang HIS";
      authStatusEl.className = "badge badge-warn";
    }
  }
  syncCoverSheetUI();

  // Apply active tab inspected via activeTab permission
  activeTabId = activeTab?.id ?? null;
  activePatientId = extractPatientIdFromUrl(activeTab?.url ?? "");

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
  syncPatientPanelVisibility();
  syncCoverSheetUI();
  syncPatientAddressUI();
  syncReferralUI();
  syncDischargeModeUI();

  // Staff directory (Settings picker), cover sheet status, and referral status are independent:
  // fetch them concurrently instead of one after another.
  let staffDirectoryPromise = Promise.resolve();
  if (hasAuthToken && (doctorSelect || staffStatusEl)) {
    staffDirectoryPromise = loadStaffDirectory().catch(() => {});
  } else if (staffStatusEl) {
    staffStatusEl.textContent = "Chưa kết nối HIS — có thể nhập mã bác sĩ thủ công.";
  }

  await Promise.all([
    staffDirectoryPromise,
    loadInitialCoverSheetStatus(),
    loadInitialReferralStatus(),
  ]);

  // Check initial cover sheet signing status cleanly without blocking UI wiring.
  async function loadInitialCoverSheetStatus() {
    if (
      !activePatientId ||
      !hasAuthToken ||
      !runtime?.sendMessage ||
      !(coverSheetSignBtn || coverSheetBadgeEl)
    ) {
      return;
    }
    const reqSeq = ++coverSheetActionSeq;
    try {
      const statusRes = await runtime.sendMessage({
        type: MESSAGE_TYPES.GET_COVER_SHEET_STATUS,
        nbDotDieuTriId: activePatientId,
      });
      if (reqSeq !== coverSheetActionSeq) {
        return;
      }
      if (statusRes?.ok && statusRes.data) {
        applyCoverSheetPayload(statusRes.data, { checked: true });
        if (statusRes.data.signed) {
          renderCoverSheetStatus(
            "success",
            statusRes.data.signerName
              ? `Tờ bìa bệnh án đã được gán ký (${statusRes.data.signerName}).`
              : "Tờ bìa bệnh án đã được gán ký."
          );
        }
      } else if (statusRes?.code === "NO_TOKEN" || statusRes?.code === "UNAUTHORIZED") {
        markAuthDisconnected();
        renderCoverSheetStatus(
          "error",
          statusRes.message || "Phiên đăng nhập đã hết hạn. Vui lòng F5 tải lại trang HIS."
        );
      }
    } catch {
      // Ignore transient initial status failures; user can still click 1-click sign directly.
    }
  }

  // Check initial referral status & hydrate patient address (diaChi).
  async function loadInitialReferralStatus() {
    if (
      !activePatientId ||
      !hasAuthToken ||
      !runtime?.sendMessage ||
      !(referralSignBtn || referralBadgeEl || patientAddressValueEl)
    ) {
      return;
    }
    const reqSeq = ++referralActionSeq;
    try {
      const refStatusRes = await runtime.sendMessage({
        type: MESSAGE_TYPES.GET_REFERRAL_STATUS,
        nbDotDieuTriId: activePatientId,
      });
      if (reqSeq !== referralActionSeq) {
        return;
      }
      if (refStatusRes?.ok && refStatusRes.data) {
        applyReferralPayload(refStatusRes.data, { checked: true });
        if (refStatusRes.data.signed) {
          renderReferralStatus(
            "success",
            refStatusRes.data.soPhieu
              ? `Giấy chuyển tuyến (${refStatusRes.data.soPhieu}) đã được gán ký.`
              : "Giấy chuyển tuyến đã được gán ký."
          );
        } else if (refStatusRes.data.hasExistingReferral) {
          renderReferralStatus(
            "warning",
            refStatusRes.data.soPhieu
              ? `Đã có Giấy chuyển tuyến (${refStatusRes.data.soPhieu}) — chưa gán ký.`
              : "Đã có Giấy chuyển tuyến nhưng chưa gán ký."
          );
        }
      } else if (refStatusRes?.code === "NO_TOKEN" || refStatusRes?.code === "UNAUTHORIZED") {
        markAuthDisconnected();
        renderReferralStatus(
          "error",
          refStatusRes.message || "Phiên đăng nhập đã hết hạn. Vui lòng F5 tải lại trang HIS."
        );
      }
    } catch {
      // Ignore transient initial status failures; user can still click 1-click referral button directly.
    }
  }
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  initPopupApp();
}
