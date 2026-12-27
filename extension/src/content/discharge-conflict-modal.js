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
    --his-primary: #0284c7;
    --his-primary-hover: #0369a1;
    --his-danger: #dc2626;
    --his-danger-hover: #b91c1c;
    --his-border: #e2e8f0;
    --his-border-strong: #cbd5e1;
    --his-surface: #f8fafc;
    --his-card-bg: #ffffff;
    --his-text: #0f172a;
    --his-text-secondary: #334155;
    --his-text-muted: #475569;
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
    background: var(--his-card-bg);
    border: 1px solid var(--his-border-strong);
    border-radius: 12px;
    box-shadow: 0 20px 44px rgba(15, 23, 42, 0.28);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    font-size: 13px;
    line-height: 1.45;
  }

  @keyframes conflictDialogEnter {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.985);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }

  @media (prefers-reduced-motion: no-preference) {
    .conflict-dialog {
      animation: conflictDialogEnter 140ms ease-out;
    }
  }

  .conflict-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    background: #fffbeb;
    border-bottom: 1px solid #fde68a;
  }

  .conflict-title {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    color: #92400e;
    min-width: 0;
  }

  .conflict-close-btn {
    appearance: none;
    border: 1px solid transparent;
    background: transparent;
    color: #92400e;
    border-radius: 6px;
    width: 26px;
    height: 26px;
    padding: 0;
    font-size: 18px;
    font-weight: 600;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
  }

  .conflict-close-btn:hover {
    background: rgba(146, 64, 14, 0.12);
    color: #78350f;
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
    color: var(--his-text-secondary);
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
    background: var(--his-surface);
    border: 1px solid var(--his-border);
    border-radius: 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .conflict-item-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--his-text);
  }

  .conflict-item-value {
    font-size: 12px;
    color: var(--his-text-muted);
    word-break: break-word;
  }

  .conflict-actions {
    padding: 12px 16px;
    background: var(--his-surface);
    border-top: 1px solid var(--his-border);
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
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

  .conflict-btn:focus-visible,
  .conflict-close-btn:focus-visible {
    outline: 2px solid var(--his-primary);
    outline-offset: 2px;
  }

  .conflict-btn-empty {
    background: var(--his-primary);
    color: #ffffff;
  }

  .conflict-btn-empty:hover {
    background: var(--his-primary-hover);
  }

  .conflict-btn-overwrite {
    background: var(--his-danger);
    color: #ffffff;
    margin-right: auto;
  }

  .conflict-btn-overwrite:hover {
    background: var(--his-danger-hover);
  }

  .conflict-btn-cancel {
    background: var(--his-card-bg);
    color: var(--his-text-secondary);
    border-color: var(--his-border-strong);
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

  const closeBtn = createEl(doc, "button", "conflict-close-btn", "×");
  closeBtn.type = "button";
  closeBtn.setAttribute?.("aria-label", "Đóng");
  closeBtn.setAttribute?.("title", "Đóng");
  header.appendChild(closeBtn);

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

  const fillEmptyBtn = createEl(
    doc,
    "button",
    "conflict-btn conflict-btn-empty",
    confirmEmptyOnlyLabel || "Chỉ điền vào ô đang trống"
  );
  fillEmptyBtn.type = "button";
  fillEmptyBtn.setAttribute?.("data-choice", CONFLICT_CHOICES.FILL_EMPTY_ONLY);

  actions.appendChild(overwriteBtn);
  actions.appendChild(cancelBtn);
  actions.appendChild(fillEmptyBtn);

  dialog.appendChild(header);
  dialog.appendChild(body);
  dialog.appendChild(actions);
  backdrop.appendChild(dialog);
  shadowRoot.appendChild(backdrop);

  const container = doc.body ?? doc.documentElement;
  container.appendChild(host);

  const focusableButtons = [closeBtn, overwriteBtn, cancelBtn, fillEmptyBtn];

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
      return;
    }

    if (event?.key === "Tab") {
      event.preventDefault?.();
      const activeEl = shadowRoot.activeElement ?? doc.activeElement ?? null;
      const currentIndex = focusableButtons.indexOf(activeEl);
      let nextIndex;
      if (event.shiftKey) {
        nextIndex = currentIndex <= 0 ? focusableButtons.length - 1 : currentIndex - 1;
      } else {
        nextIndex = currentIndex === -1 || currentIndex >= focusableButtons.length - 1
          ? 0
          : currentIndex + 1;
      }
      focusableButtons[nextIndex]?.focus?.();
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

  closeBtn.addEventListener("click", () => close(CONFLICT_CHOICES.CANCEL));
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
