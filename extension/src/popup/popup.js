import { copyTextToClipboard } from "../content/clipboard.js";
import { formatCombinedSurgeryText } from "../content/floating-widget.js";
import { HIS_WEB_ORIGIN } from "../shared/constants.js";
import { extractPatientIdFromUrl } from "../shared/url-parser.js";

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
 * Initializes the MV3 toolbar status popup.
 *
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   nav?: Navigator,
 *   runtime?: typeof chrome.runtime,
 *   tabs?: typeof chrome.tabs
 * }} [deps]
 */
export async function initPopupApp({
  doc = globalThis.document,
  win = globalThis.window,
  nav = globalThis.navigator,
  runtime = globalThis.chrome?.runtime,
  tabs = globalThis.chrome?.tabs,
} = {}) {
  const authStatusEl = doc.getElementById("auth-status");
  const patientIdEl = doc.getElementById("patient-id");
  const fetchBtn = doc.getElementById("fetch-btn");
  const openHisBtn = doc.getElementById("open-his-btn");
  const resultSection = doc.getElementById("result-section");

  let activePatientId = null;
  let isLoading = false;

  function renderError(message) {
    resultSection.hidden = false;
    clearElement(resultSection);
    resultSection.appendChild(
      createEl(doc, "div", "status-box status-error", message || "Không thể tải dữ liệu.")
    );
  }

  function renderResult(data) {
    resultSection.hidden = false;
    clearElement(resultSection);

    const hasDiagnosis = Boolean(data?.chanDoan);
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
  }

  openHisBtn.addEventListener("click", () => {
    if (tabs?.create) {
      Promise.resolve(tabs.create({ url: HIS_WEB_ORIGIN })).catch(() => {});
    }
  });

  fetchBtn.addEventListener("click", async () => {
    if (!activePatientId || isLoading || !runtime?.sendMessage) {
      return;
    }
    isLoading = true;
    fetchBtn.disabled = true;
    resultSection.hidden = false;
    clearElement(resultSection);
    resultSection.appendChild(
      createEl(doc, "div", "status-box status-loading", "Đang tải phiếu phẫu thuật...")
    );

    try {
      const response = await runtime.sendMessage({
        type: "GET_LATEST_SURGERY",
        nbDotDieuTriId: activePatientId,
      });
      if (response?.ok && response.data) {
        renderResult(response.data);
      } else {
        renderError(response?.message || "Không thể tải phiếu phẫu thuật.");
      }
    } catch (error) {
      renderError(error?.message || "Lỗi giao tiếp với Service Worker.");
    } finally {
      isLoading = false;
      fetchBtn.disabled = !activePatientId;
    }
  });

  // Load auth status from Service Worker
  try {
    if (runtime?.sendMessage) {
      const auth = await runtime.sendMessage({ type: "GET_AUTH_STATUS" });
      if (auth?.ok && auth.hasToken) {
        authStatusEl.textContent = "Đã kết nối HIS";
        authStatusEl.className = "badge badge-ok";
      } else {
        authStatusEl.textContent = "Chưa có token — hãy F5 trang HIS";
        authStatusEl.className = "badge badge-warn";
      }
    }
  } catch {
    authStatusEl.textContent = "Không thể kiểm tra trạng thái";
    authStatusEl.className = "badge badge-warn";
  }

  // Inspect active tab via activeTab permission
  try {
    if (tabs?.query) {
      const queried = await tabs.query({ active: true, currentWindow: true });
      const activeUrl = queried?.[0]?.url ?? "";
      activePatientId = extractPatientIdFromUrl(activeUrl);
    }
  } catch {
    activePatientId = null;
  }

  if (activePatientId) {
    patientIdEl.textContent = activePatientId;
    fetchBtn.disabled = false;
  } else {
    patientIdEl.textContent = "Chưa mở trang bệnh nhân";
    fetchBtn.disabled = true;
  }
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  initPopupApp();
}
