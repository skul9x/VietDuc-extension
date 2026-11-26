import { TEMPLATE_CASES } from "../shared/constants.js";
import { normalizeDiagnosis, normalizeTemplateCase } from "../shared/discharge-domain.js";

const WIDGET_ROOT_ID = "his-surgery-helper-root";
const COPY_FEEDBACK_MS = 1500;

const WIDGET_STYLES = `
  :host {
    all: initial !important;
    display: block !important;
    position: fixed !important;
    bottom: 24px !important;
    right: 24px !important;
    z-index: 2147483000 !important;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif !important;
    color: #0f172a !important;
  }

  :host([hidden]) {
    display: none !important;
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  .widget-shell {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 10px;
  }

  .card {
    width: 376px;
    max-width: calc(100vw - 48px);
    background: #ffffff;
    border: 1px solid #cbd5e1;
    border-radius: 12px;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18);
    overflow: hidden;
    font-size: 13px;
    line-height: 1.45;
  }

  .card[hidden] {
    display: none;
  }

  .card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 12px;
    background: #0284c7;
    color: #ffffff;
  }

  .card-title {
    font-size: 13px;
    font-weight: 600;
    margin: 0;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .icon-btn {
    appearance: none;
    border: none;
    background: rgba(255, 255, 255, 0.18);
    color: #ffffff;
    width: 24px;
    height: 24px;
    border-radius: 6px;
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .icon-btn:hover {
    background: rgba(255, 255, 255, 0.3);
  }

  .card-body {
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .status-box {
    padding: 10px;
    border-radius: 8px;
    font-size: 13px;
  }

  .status-loading,
  .status-info {
    background: #f0f9ff;
    color: #0369a1;
    border: 1px solid #bae6fd;
  }

  .status-success {
    background: #f0fdf4;
    color: #166534;
    border: 1px solid #bbf7d0;
  }

  .status-warning {
    background: #fffbeb;
    color: #92400e;
    border: 1px solid #fde68a;
  }

  .status-error {
    background: #fef2f2;
    color: #b91c1c;
    border: 1px solid #fecaca;
  }

  .status-details {
    margin: 6px 0 0;
    padding-left: 16px;
    font-size: 12px;
  }

  .field-group {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 10px;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
  }

  .field-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .field-label {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: #475569;
  }

  .field-value {
    font-size: 13px;
    color: #0f172a;
    word-break: break-word;
    white-space: pre-wrap;
  }

  .field-muted {
    color: #64748b;
    font-style: italic;
  }

  .copy-btn {
    appearance: none;
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #0f172a;
    border-radius: 6px;
    padding: 3px 8px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
  }

  .copy-btn:hover:not(:disabled) {
    background: #f1f5f9;
  }

  .copy-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .copy-all-btn {
    appearance: none;
    width: 100%;
    border: none;
    background: #0284c7;
    color: #ffffff;
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .copy-all-btn:hover {
    background: #0369a1;
  }

  .discharge-controls {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid #e2e8f0;
  }

  .discharge-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .discharge-label {
    font-size: 12px;
    font-weight: 600;
    color: #334155;
  }

  .template-toggle {
    display: inline-flex;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    overflow: hidden;
    background: #f8fafc;
  }

  .toggle-btn {
    appearance: none;
    border: none;
    background: transparent;
    color: #475569;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .toggle-btn:hover:not(:disabled) {
    background: #e2e8f0;
  }

  .toggle-btn[aria-pressed="true"],
  .toggle-btn-active {
    background: #0284c7;
    color: #ffffff;
  }

  .toggle-btn[aria-pressed="true"]:hover:not(:disabled),
  .toggle-btn-active:hover:not(:disabled) {
    background: #0369a1;
  }

  .toggle-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .autofill-btn {
    appearance: none;
    width: 100%;
    border: none;
    background: #059669;
    color: #ffffff;
    border-radius: 8px;
    padding: 9px 12px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .autofill-btn:hover:not(:disabled) {
    background: #047857;
  }

  .autofill-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .autofill-status-slot:empty {
    display: none;
  }

  .retry-btn {
    appearance: none;
    margin-top: 8px;
    border: 1px solid #fca5a5;
    background: #ffffff;
    color: #b91c1c;
    border-radius: 6px;
    padding: 5px 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .fab-btn {
    appearance: none;
    border: none;
    background: #0284c7;
    color: #ffffff;
    border-radius: 9999px;
    padding: 10px 16px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 6px 18px rgba(2, 132, 199, 0.35);
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .fab-btn:hover {
    background: #0369a1;
  }
`;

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
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

/**
 * Formats the combined multi-line clipboard payload for diagnosis and surgery name.
 *
 * @param {{ chanDoan?: string | null, tenDichVu?: string | null }} data
 * @returns {string}
 */
export function formatCombinedSurgeryText(data) {
  const chanDoan = data?.chanDoan ? String(data.chanDoan) : "Không có";
  const tenDichVu = data?.tenDichVu ? String(data.tenDichVu) : "";
  return `Sau phẫu thuật: ${chanDoan}\nTên phẫu thuật: ${tenDichVu}`;
}

/**
 * Creates the Shadow DOM floating button and result card widget.
 *
 * @param {{
 *   doc?: Document,
 *   initialTemplateCase?: "lung" | "co",
 *   onFetch?: (patientId: string) => void,
 *   onCopy?: (text: string) => Promise<boolean> | boolean,
 *   onAutofill?: (info: { patientId: string | null, surgeryData: object | null, templateCase: "lung" | "co" }) => void,
 *   onTemplateChange?: (templateCase: "lung" | "co") => void
 * }} [options]
 */
export function createFloatingWidget({
  doc = globalThis.document,
  initialTemplateCase = TEMPLATE_CASES.LUNG,
  onFetch = () => {},
  onCopy = () => false,
  onAutofill = () => {},
  onTemplateChange = () => {},
} = {}) {
  const existing = doc.getElementById?.(WIDGET_ROOT_ID);
  if (existing) {
    existing.remove?.() ?? existing.parentNode?.removeChild?.(existing);
  }

  const host = doc.createElement("div");
  host.id = WIDGET_ROOT_ID;
  host.hidden = true;

  const shadowRoot = host.attachShadow({ mode: "open" });

  const styleEl = doc.createElement("style");
  styleEl.textContent = WIDGET_STYLES;
  shadowRoot.appendChild(styleEl);

  const shell = createEl(doc, "div", "widget-shell");
  const card = createEl(doc, "div", "card");
  card.hidden = true;

  const header = createEl(doc, "div", "card-header");
  const title = createEl(doc, "h2", "card-title", "Phiếu phẫu thuật (P114)");
  const headerActions = createEl(doc, "div", "header-actions");

  const refreshBtn = createEl(doc, "button", "icon-btn", "↻");
  refreshBtn.type = "button";
  refreshBtn.setAttribute?.("aria-label", "Tải lại");
  refreshBtn.title = "Tải lại";

  const closeBtn = createEl(doc, "button", "icon-btn", "×");
  closeBtn.type = "button";
  closeBtn.setAttribute?.("aria-label", "Đóng");
  closeBtn.title = "Đóng";

  headerActions.appendChild(refreshBtn);
  headerActions.appendChild(closeBtn);
  header.appendChild(title);
  header.appendChild(headerActions);

  const cardBody = createEl(doc, "div", "card-body");
  card.appendChild(header);
  card.appendChild(cardBody);

  const fabBtn = createEl(doc, "button", "fab-btn", "PT mới nhất");
  fabBtn.type = "button";

  shell.appendChild(card);
  shell.appendChild(fabBtn);
  shadowRoot.appendChild(shell);

  const container = doc.body ?? doc.documentElement;
  container.appendChild(host);

  let currentPatientId = null;
  let currentState = "idle"; // "idle" | "loading" | "success" | "error"
  let currentData = null;
  let defaultTemplateCase = normalizeTemplateCase(initialTemplateCase);
  let activeTemplateCase = defaultTemplateCase;
  let isAutofillBusy = false;
  let lungToggleBtn = null;
  let coToggleBtn = null;
  let autofillBtn = null;
  let autofillStatusSlot = null;
  const feedbackTimers = new Set();

  function clearFeedbackTimers() {
    for (const timer of feedbackTimers) {
      clearTimeout(timer);
    }
    feedbackTimers.clear();
  }

  function clearBody() {
    clearFeedbackTimers();
    lungToggleBtn = null;
    coToggleBtn = null;
    autofillBtn = null;
    autofillStatusSlot = null;
    clearElement(cardBody);
  }

  function syncToggleButtons() {
    if (!lungToggleBtn || !coToggleBtn) {
      return;
    }
    const isLung = activeTemplateCase === TEMPLATE_CASES.LUNG;
    lungToggleBtn.setAttribute?.("aria-pressed", isLung ? "true" : "false");
    coToggleBtn.setAttribute?.("aria-pressed", isLung ? "false" : "true");
    lungToggleBtn.className = isLung ? "toggle-btn toggle-btn-active" : "toggle-btn";
    coToggleBtn.className = isLung ? "toggle-btn" : "toggle-btn toggle-btn-active";
    lungToggleBtn.disabled = isAutofillBusy;
    coToggleBtn.disabled = isAutofillBusy;
  }

  function syncAutofillButtonState() {
    if (!autofillBtn) {
      return;
    }
    const hasDiagnosis = Boolean(normalizeDiagnosis(currentData?.chanDoan));
    autofillBtn.disabled = !hasDiagnosis || isAutofillBusy;
    autofillBtn.textContent = isAutofillBusy ? "Đang điền..." : "Điền thông tin ra viện";
  }

  function renderStatusInto(slot, status) {
    if (!slot) {
      return;
    }
    clearElement(slot);
    if (!status || !status.message) {
      return;
    }

    const typeClassMap = {
      info: "status-info",
      success: "status-success",
      warning: "status-warning",
      error: "status-error",
    };
    const toneClass = typeClassMap[status.type] ?? "status-info";
    const box = createEl(doc, "div", `status-box ${toneClass}`);
    box.appendChild(createEl(doc, "div", null, String(status.message)));

    if (Array.isArray(status.details) && status.details.length > 0) {
      const ul = createEl(doc, "ul", "status-details");
      for (const detail of status.details) {
        ul.appendChild(createEl(doc, "li", null, String(detail)));
      }
      box.appendChild(ul);
    }

    slot.appendChild(box);
  }

  function attachCopyFeedback(button, getText) {
    const defaultLabel = button.textContent;
    button.addEventListener("click", () => {
      const text = getText();
      if (!text) {
        return;
      }
      Promise.resolve(onCopy(text))
        .then((ok) => {
          if (!ok) {
            return;
          }
          button.textContent = "Đã copy";
          const timer = setTimeout(() => {
            feedbackTimers.delete(timer);
            button.textContent = defaultLabel;
          }, COPY_FEEDBACK_MS);
          feedbackTimers.add(timer);
        })
        .catch(() => {});
    });
  }

  function triggerFetch() {
    if (!currentPatientId || currentState === "loading") {
      return;
    }
    setLoading();
    onFetch(currentPatientId);
  }

  fabBtn.addEventListener("click", () => {
    if (!currentPatientId) {
      return;
    }
    if (currentState === "success" && !card.hidden) {
      card.hidden = true;
      return;
    }
    if (currentState === "success" && card.hidden) {
      card.hidden = false;
      return;
    }
    triggerFetch();
  });

  refreshBtn.addEventListener("click", () => {
    triggerFetch();
  });

  closeBtn.addEventListener("click", () => {
    card.hidden = true;
  });

  function setPatientId(patientId) {
    const normalized = patientId ? String(patientId) : null;
    if (!normalized) {
      hide();
      return;
    }
    if (normalized !== currentPatientId) {
      currentPatientId = normalized;
      currentState = "idle";
      currentData = null;
      isAutofillBusy = false;
      activeTemplateCase = defaultTemplateCase;
      refreshBtn.disabled = false;
      card.hidden = true;
      clearBody();
    }
    host.hidden = false;
  }

  function hide() {
    currentPatientId = null;
    currentState = "idle";
    currentData = null;
    isAutofillBusy = false;
    activeTemplateCase = defaultTemplateCase;
    refreshBtn.disabled = false;
    host.hidden = true;
    card.hidden = true;
    clearBody();
  }

  function setLoading() {
    currentState = "loading";
    isAutofillBusy = false;
    refreshBtn.disabled = true;
    card.hidden = false;
    clearBody();
    const loadingBox = createEl(
      doc,
      "div",
      "status-box status-loading",
      "Đang tải phiếu phẫu thuật..."
    );
    cardBody.appendChild(loadingBox);
  }

  function setResult(data) {
    currentState = "success";
    currentData = data ?? {};
    isAutofillBusy = false;
    refreshBtn.disabled = false;
    card.hidden = false;
    clearBody();

    const hasDiagnosis = Boolean(normalizeDiagnosis(currentData.chanDoan));
    const diagnosisGroup = createEl(doc, "div", "field-group");
    const diagnosisHeader = createEl(doc, "div", "field-header");
    diagnosisHeader.appendChild(createEl(doc, "span", "field-label", "Chẩn đoán sau phẫu thuật"));

    const copyDiagnosisBtn = createEl(doc, "button", "copy-btn", "Copy");
    copyDiagnosisBtn.type = "button";
    copyDiagnosisBtn.disabled = !hasDiagnosis;
    attachCopyFeedback(copyDiagnosisBtn, () => currentData?.chanDoan ?? "");
    diagnosisHeader.appendChild(copyDiagnosisBtn);

    const diagnosisValue = createEl(
      doc,
      "div",
      hasDiagnosis ? "field-value" : "field-value field-muted",
      hasDiagnosis
        ? String(currentData.chanDoan)
        : "Chưa có XML chữ ký (chỉ lấy được tên phẫu thuật)"
    );
    diagnosisGroup.appendChild(diagnosisHeader);
    diagnosisGroup.appendChild(diagnosisValue);
    cardBody.appendChild(diagnosisGroup);

    const serviceText = currentData.tenDichVu ? String(currentData.tenDichVu) : "";
    const serviceGroup = createEl(doc, "div", "field-group");
    const serviceHeader = createEl(doc, "div", "field-header");
    serviceHeader.appendChild(createEl(doc, "span", "field-label", "Tên phẫu thuật"));

    const copyServiceBtn = createEl(doc, "button", "copy-btn", "Copy");
    copyServiceBtn.type = "button";
    copyServiceBtn.disabled = !serviceText;
    attachCopyFeedback(copyServiceBtn, () => serviceText);
    serviceHeader.appendChild(copyServiceBtn);

    const serviceValue = createEl(
      doc,
      "div",
      serviceText ? "field-value" : "field-value field-muted",
      serviceText || "Không có tên phẫu thuật"
    );
    serviceGroup.appendChild(serviceHeader);
    serviceGroup.appendChild(serviceValue);
    cardBody.appendChild(serviceGroup);

    const copyAllBtn = createEl(doc, "button", "copy-all-btn", "Copy cả 2");
    copyAllBtn.type = "button";
    attachCopyFeedback(copyAllBtn, () => formatCombinedSurgeryText(currentData));
    cardBody.appendChild(copyAllBtn);

    // Discharge auto-fill controls (Phase 03)
    const dischargeControls = createEl(doc, "div", "discharge-controls");
    const templateRow = createEl(doc, "div", "discharge-row");
    templateRow.appendChild(createEl(doc, "span", "discharge-label", "Mẫu diễn biến:"));

    const toggleGroup = createEl(doc, "div", "template-toggle");
    toggleGroup.setAttribute?.("role", "group");
    toggleGroup.setAttribute?.("aria-label", "Chọn mẫu diễn biến lâm sàng");

    lungToggleBtn = createEl(doc, "button", "toggle-btn", "Lưng");
    lungToggleBtn.type = "button";
    lungToggleBtn.setAttribute?.("data-case", TEMPLATE_CASES.LUNG);
    lungToggleBtn.addEventListener("click", () => {
      if (isAutofillBusy) {
        return;
      }
      setTemplateCase(TEMPLATE_CASES.LUNG);
      onTemplateChange(TEMPLATE_CASES.LUNG);
    });

    coToggleBtn = createEl(doc, "button", "toggle-btn", "Cổ");
    coToggleBtn.type = "button";
    coToggleBtn.setAttribute?.("data-case", TEMPLATE_CASES.CO);
    coToggleBtn.addEventListener("click", () => {
      if (isAutofillBusy) {
        return;
      }
      setTemplateCase(TEMPLATE_CASES.CO);
      onTemplateChange(TEMPLATE_CASES.CO);
    });

    toggleGroup.appendChild(lungToggleBtn);
    toggleGroup.appendChild(coToggleBtn);
    templateRow.appendChild(toggleGroup);
    dischargeControls.appendChild(templateRow);

    autofillBtn = createEl(doc, "button", "autofill-btn", "Điền thông tin ra viện");
    autofillBtn.type = "button";
    autofillBtn.addEventListener("click", () => {
      if (isAutofillBusy || autofillBtn.disabled) {
        return;
      }
      onAutofill({
        patientId: currentPatientId,
        surgeryData: currentData,
        templateCase: activeTemplateCase,
      });
    });
    dischargeControls.appendChild(autofillBtn);

    autofillStatusSlot = createEl(doc, "div", "autofill-status-slot");
    dischargeControls.appendChild(autofillStatusSlot);

    cardBody.appendChild(dischargeControls);

    syncToggleButtons();
    syncAutofillButtonState();

    if (!hasDiagnosis) {
      renderStatusInto(autofillStatusSlot, {
        type: "warning",
        message:
          "Thiếu Chẩn đoán sau phẫu thuật (phiếu phẫu thuật chưa có XML chữ ký). Không thể điền thông tin ra viện.",
      });
    }
  }

  function setError(message, code) {
    currentState = "error";
    currentData = null;
    isAutofillBusy = false;
    refreshBtn.disabled = false;
    card.hidden = false;
    clearBody();

    let displayMessage = message ? String(message) : "Không thể tải thông tin phẫu thuật.";
    if (
      (code === "NO_TOKEN" || code === "UNAUTHORIZED") &&
      !displayMessage.includes("Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới")
    ) {
      displayMessage = `${displayMessage} Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới.`;
    }

    const errorBox = createEl(doc, "div", "status-box status-error");
    const errorText = createEl(doc, "div", null, displayMessage);
    errorBox.appendChild(errorText);

    if (code !== "CONTEXT_INVALIDATED") {
      const retryBtn = createEl(doc, "button", "retry-btn", "Thử lại");
      retryBtn.type = "button";
      retryBtn.addEventListener("click", () => {
        if (currentState === "loading") {
          return;
        }
        retryBtn.disabled = true;
        triggerFetch();
      });
      errorBox.appendChild(retryBtn);
    }

    cardBody.appendChild(errorBox);
  }

  function setTemplateCase(nextCase) {
    activeTemplateCase = normalizeTemplateCase(nextCase);
    syncToggleButtons();
  }

  function setDefaultTemplateCase(nextDefaultCase) {
    defaultTemplateCase = normalizeTemplateCase(nextDefaultCase);
    activeTemplateCase = defaultTemplateCase;
    syncToggleButtons();
  }

  function getTemplateCase() {
    return activeTemplateCase;
  }

  function setAutofillBusy(busy) {
    isAutofillBusy = Boolean(busy);
    syncToggleButtons();
    syncAutofillButtonState();
  }

  function setAutofillStatus(status) {
    if (autofillStatusSlot) {
      renderStatusInto(autofillStatusSlot, status);
      return;
    }
    if (status && status.message && currentPatientId) {
      card.hidden = false;
      clearBody();
      const slot = createEl(doc, "div", "autofill-status-slot");
      cardBody.appendChild(slot);
      autofillStatusSlot = slot;
      renderStatusInto(slot, status);
    }
  }

  function destroy() {
    clearFeedbackTimers();
    host.remove?.() ?? host.parentNode?.removeChild?.(host);
  }

  return {
    host,
    shadowRoot,
    setPatientId,
    hide,
    setLoading,
    setResult,
    setError,
    setTemplateCase,
    setDefaultTemplateCase,
    getTemplateCase,
    setAutofillBusy,
    setAutofillStatus,
    destroy,
  };
}
