import { CONFLICT_CHOICES } from "../shared/constants.js";

export { CONFLICT_CHOICES };

const CONFLICT_MODAL_ROOT_ID = "his-discharge-conflict-root";
const MAX_PREVIEW_CHARS = 90;
const activeCloseByDoc = new WeakMap();

const CONFLICT_MODAL_STYLES = `
  :host {
    all: initial !important;
    position: fixed !important;
    inset: 0 !important;
    z-index: 2147483647 !important;
    display: flex !important;
    align-items: center !important;
    justify-content: center !important;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif !important;
    color: #0f172a !important;
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  .conflict-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.52);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .conflict-dialog {
    width: 460px;
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 40px);
    background: #ffffff;
    border: 1px solid #cbd5e1;
    border-radius: 12px;
    box-shadow: 0 20px 44px rgba(15, 23, 42, 0.28);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    font-size: 13px;
    line-height: 1.45;
  }

  .conflict-header {
    padding: 12px 16px;
    background: #fffbeb;
    border-bottom: 1px solid #fde68a;
  }

  .conflict-title {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    color: #92400e;
  }

  .conflict-body {
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow-y: auto;
  }

  .conflict-desc {
    margin: 0;
    color: #334155;
    font-size: 13px;
  }

  .conflict-list {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 220px;
    overflow-y: auto;
  }

  .conflict-item {
    padding: 8px 10px;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .conflict-item-label {
    font-size: 12px;
    font-weight: 600;
    color: #0f172a;
  }

  .conflict-item-value {
    font-size: 12px;
    color: #475569;
    word-break: break-word;
  }

  .conflict-actions {
    padding: 12px 16px;
    background: #f8fafc;
    border-top: 1px solid #e2e8f0;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: flex-end;
  }

  .conflict-btn {
    appearance: none;
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid transparent;
  }

  .conflict-btn-empty {
    background: #0284c7;
    color: #ffffff;
  }

  .conflict-btn-empty:hover {
    background: #0369a1;
  }

  .conflict-btn-overwrite {
    background: #dc2626;
    color: #ffffff;
  }

  .conflict-btn-overwrite:hover {
    background: #b91c1c;
  }

  .conflict-btn-cancel {
    background: #ffffff;
    color: #334155;
    border-color: #cbd5e1;
  }

  .conflict-btn-cancel:hover {
    background: #f1f5f9;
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

function truncatePreview(value, maxChars = MAX_PREVIEW_CHARS) {
  const text = String(value ?? "").trim();
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars - 1)}…`;
}

/**
 * Displays an isolated Shadow DOM confirmation dialog over the HIS page when one or more
 * target discharge fields already contain data. All dynamic field labels and values are
 * rendered strictly via `.textContent`.
 *
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   occupiedFields?: Array<{ key?: string, label?: string, text?: string }>,
 *   title?: string,
 *   subtitle?: string,
 *   confirmEmptyOnlyLabel?: string,
 *   confirmOverwriteLabel?: string,
 *   cancelLabel?: string,
 *   onResolve?: (choice: "fill_empty_only" | "overwrite_all" | "cancel") => void
 * }} [options]
 * @returns {{
 *   host: Element,
 *   shadowRoot: ShadowRoot,
 *   promise: Promise<"fill_empty_only" | "overwrite_all" | "cancel">,
 *   close: (choice?: "fill_empty_only" | "overwrite_all" | "cancel") => void
 * }}
 */
export function showDischargeConflictModal({
  doc = globalThis.document,
  win = globalThis.window,
  occupiedFields = [],
  title: customTitle,
  subtitle: customSubtitle,
  confirmEmptyOnlyLabel,
  confirmOverwriteLabel,
  cancelLabel,
  onResolve,
} = {}) {
  const previousClose = doc && typeof doc === "object" ? activeCloseByDoc.get(doc) : null;
  if (typeof previousClose === "function") {
    previousClose(CONFLICT_CHOICES.CANCEL);
  }

  const existing = doc.getElementById?.(CONFLICT_MODAL_ROOT_ID);
  if (existing) {
    existing.remove?.() ?? existing.parentNode?.removeChild?.(existing);
  }

  const previouslyFocused = doc.activeElement ?? null;

  const host = doc.createElement("div");
  host.id = CONFLICT_MODAL_ROOT_ID;

  const shadowRoot = host.attachShadow({ mode: "open" });

  const styleEl = doc.createElement("style");
  styleEl.textContent = CONFLICT_MODAL_STYLES;
  shadowRoot.appendChild(styleEl);

  const backdrop = createEl(doc, "div", "conflict-backdrop");
  const dialog = createEl(doc, "div", "conflict-dialog");
  dialog.setAttribute?.("role", "dialog");
  dialog.setAttribute?.("aria-modal", "true");
  dialog.setAttribute?.("aria-labelledby", "conflict-modal-title");
  dialog.tabIndex = -1;

  const header = createEl(doc, "div", "conflict-header");
  const title = createEl(
    doc,
    "h3",
    "conflict-title",
    customTitle || "Phát hiện trường đã có dữ liệu"
  );
  title.id = "conflict-modal-title";
  header.appendChild(title);

  const body = createEl(doc, "div", "conflict-body");
  const fields = Array.isArray(occupiedFields) ? occupiedFields : [];
  const desc = createEl(
    doc,
    "p",
    "conflict-desc",
    customSubtitle ||
    `Có ${fields.length} ô trong Thông tin ra viện đã có nội dung sẵn. Vui lòng chọn cách điền:`
  );
  body.appendChild(desc);

  const list = createEl(doc, "ul", "conflict-list");
  for (const field of fields) {
    const item = createEl(doc, "li", "conflict-item");
    item.appendChild(
      createEl(doc, "span", "conflict-item-label", String(field?.label ?? field?.key ?? ""))
    );
    const preview = truncatePreview(field?.text ?? "");
    if (preview) {
      item.appendChild(createEl(doc, "span", "conflict-item-value", preview));
    }
    list.appendChild(item);
  }
  body.appendChild(list);

  const actions = createEl(doc, "div", "conflict-actions");

  const fillEmptyBtn = createEl(
    doc,
    "button",
    "conflict-btn conflict-btn-empty",
    confirmEmptyOnlyLabel || "Chỉ điền vào ô đang trống"
  );
  fillEmptyBtn.type = "button";
  fillEmptyBtn.setAttribute?.("data-choice", CONFLICT_CHOICES.FILL_EMPTY_ONLY);

  const overwriteBtn = createEl(
    doc,
    "button",
    "conflict-btn conflict-btn-overwrite",
    confirmOverwriteLabel || "Ghi đè tất cả"
  );
  overwriteBtn.type = "button";
  overwriteBtn.setAttribute?.("data-choice", CONFLICT_CHOICES.OVERWRITE_ALL);

  const cancelBtn = createEl(
    doc,
    "button",
    "conflict-btn conflict-btn-cancel",
    cancelLabel || "Hủy"
  );
  cancelBtn.type = "button";
  cancelBtn.setAttribute?.("data-choice", CONFLICT_CHOICES.CANCEL);

  actions.appendChild(cancelBtn);
  actions.appendChild(overwriteBtn);
  actions.appendChild(fillEmptyBtn);

  dialog.appendChild(header);
  dialog.appendChild(body);
  dialog.appendChild(actions);
  backdrop.appendChild(dialog);
  shadowRoot.appendChild(backdrop);

  const container = doc.body ?? doc.documentElement;
  container.appendChild(host);

  let settled = false;
  let resolvePromise;
  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
  });

  const handleKeyDown = (event) => {
    if (event?.key === "Escape") {
      event.preventDefault?.();
      event.stopPropagation?.();
      close(CONFLICT_CHOICES.CANCEL);
    }
  };

  function close(choice = CONFLICT_CHOICES.CANCEL) {
    if (settled) {
      return;
    }
    settled = true;

    if (doc && typeof doc === "object" && activeCloseByDoc.get(doc) === close) {
      activeCloseByDoc.delete(doc);
    }

    doc.removeEventListener?.("keydown", handleKeyDown, true);
    win?.removeEventListener?.("keydown", handleKeyDown, true);
    dialog.removeEventListener?.("keydown", handleKeyDown);
    host.remove?.() ?? host.parentNode?.removeChild?.(host);

    if (previouslyFocused && typeof previouslyFocused.focus === "function") {
      try {
        previouslyFocused.focus();
      } catch {
        // Ignore focus restoration failures on detached elements.
      }
    }

    onResolve?.(choice);
    resolvePromise(choice);
  }

  if (doc && typeof doc === "object") {
    activeCloseByDoc.set(doc, close);
  }

  fillEmptyBtn.addEventListener("click", () => close(CONFLICT_CHOICES.FILL_EMPTY_ONLY));
  overwriteBtn.addEventListener("click", () => close(CONFLICT_CHOICES.OVERWRITE_ALL));
  cancelBtn.addEventListener("click", () => close(CONFLICT_CHOICES.CANCEL));

  backdrop.addEventListener("click", (event) => {
    if (event?.target === backdrop) {
      close(CONFLICT_CHOICES.CANCEL);
    }
  });

  doc.addEventListener?.("keydown", handleKeyDown, true);
  win?.addEventListener?.("keydown", handleKeyDown, true);
  dialog.addEventListener("keydown", handleKeyDown);

  if (typeof fillEmptyBtn.focus === "function") {
    fillEmptyBtn.focus();
  }

  return {
    host,
    shadowRoot,
    promise,
    close,
  };
}
