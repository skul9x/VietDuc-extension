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
    width: 360px;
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

  .status-loading {
    background: #f0f9ff;
    color: #0369a1;
  }

  .status-error {
    background: #fef2f2;
    color: #b91c1c;
    border: 1px solid #fecaca;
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

  .copy-btn:hover {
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
 *   onFetch?: (patientId: string) => void,
 *   onCopy?: (text: string) => Promise<boolean> | boolean
 * }} [options]
 */
export function createFloatingWidget({
  doc = globalThis.document,
  onFetch = () => {},
  onCopy = () => false,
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
  const feedbackTimers = new Set();

  function clearFeedbackTimers() {
    for (const timer of feedbackTimers) {
      clearTimeout(timer);
    }
    feedbackTimers.clear();
  }

  function clearBody() {
    clearFeedbackTimers();
    while (cardBody.firstChild) {
      cardBody.removeChild(cardBody.firstChild);
    }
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
    refreshBtn.disabled = false;
    host.hidden = true;
    card.hidden = true;
    clearBody();
  }

  function setLoading() {
    currentState = "loading";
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
    refreshBtn.disabled = false;
    card.hidden = false;
    clearBody();

    const hasDiagnosis = Boolean(currentData.chanDoan);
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
  }

  function setError(message, code) {
    currentState = "error";
    currentData = null;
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

    cardBody.appendChild(errorBox);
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
    destroy,
  };
}
