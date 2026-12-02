import { DISCHARGE_MODES, TEMPLATE_CASES } from "../shared/constants.js";
import { buildCoverSheetEditorUrl } from "../shared/cover-sheet-domain.js";
import {
  normalizeDiagnosis,
  normalizeDischargeMode,
  normalizeTemplateCase,
} from "../shared/discharge-domain.js";

const WIDGET_ROOT_ID = "his-surgery-helper-root";
const CONFLICT_ROOT_ID = "his-discharge-conflict-root";
const COPY_FEEDBACK_MS = 1500;
const SKIP_ADDRESS_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "TEXTAREA",
  "INPUT",
  "SELECT",
  "SVG",
]);
const BLOCK_ADDRESS_TAGS = new Set([
  "DIV",
  "P",
  "LI",
  "TR",
  "TD",
  "TH",
  "SECTION",
  "HEADER",
  "FOOTER",
  "ARTICLE",
  "ASIDE",
  "MAIN",
  "NAV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "BR",
]);

const WIDGET_STYLES = `
  :host {
    all: initial !important;
    display: block !important;
    position: fixed !important;
    bottom: 24px !important;
    bottom: calc(24px + env(safe-area-inset-bottom, 0px)) !important;
    left: 24px !important;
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
    align-items: flex-start;
    gap: 10px;
  }

  .card {
    width: 384px;
    max-width: calc(100vw - 48px);
    max-height: calc(100vh - 220px);
    background: #ffffff;
    border: 1px solid #cbd5e1;
    border-radius: 12px;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18);
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    font-size: 13px;
    line-height: 1.45;
  }

  .card[hidden] {
    display: none;
  }

  .card-header {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    background: #0284c7;
    color: #ffffff;
  }

  .card-title-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .card-title {
    font-size: 13px;
    font-weight: 600;
    margin: 0;
    white-space: nowrap;
  }

  .origin-chip {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 9999px;
    background: rgba(255, 255, 255, 0.22);
    color: #ffffff;
    font-size: 10px;
    font-weight: 600;
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .origin-chip[hidden] {
    display: none;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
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

  .tab-list {
    display: flex;
    gap: 4px;
    padding: 6px 10px;
    background: #f1f5f9;
    border-bottom: 1px solid #cbd5e1;
  }

  .tab-btn {
    appearance: none;
    flex: 1;
    border: 1px solid transparent;
    background: transparent;
    color: #475569;
    border-radius: 7px;
    padding: 6px 8px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    text-align: center;
    transition: background-color 140ms ease, color 140ms ease;
  }

  .tab-btn:hover {
    background: #e2e8f0;
    color: #0f172a;
  }

  .tab-btn[aria-selected="true"],
  .tab-btn-active {
    background: #ffffff;
    color: #0369a1;
    border-color: #cbd5e1;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  }

  .tab-btn:focus-visible {
    outline: 2px solid #0284c7;
    outline-offset: 1px;
  }

  .tab-panel[hidden] {
    display: none;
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
    user-select: none;
    -webkit-user-select: none;
  }

  .patient-address-section {
    padding: 8px 12px;
    border-bottom: 1px solid #e2e8f0;
    background: #f8fafc;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .patient-address-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .patient-address-label {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: #475569;
  }

  .patient-address-value {
    font-size: 12px;
    color: #0f172a;
    word-break: break-word;
    white-space: pre-wrap;
    user-select: text;
    -webkit-user-select: text;
    cursor: text;
  }

  .address-copy-btn {
    appearance: none;
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #0f172a;
    border-radius: 6px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
    user-select: none;
    -webkit-user-select: none;
  }

  .address-copy-btn:hover:not(:disabled) {
    background: #f1f5f9;
  }

  .address-copy-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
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

  .autofill-hint {
    font-size: 11px;
    color: #475569;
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

  .fab-bar {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .fab-bar[hidden] {
    display: none;
  }

  @keyframes his-fab-slide-up {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .fab-bar[data-open="true"] > button {
    animation: his-fab-slide-up 200ms cubic-bezier(0.4, 0, 0.2, 1) both;
  }

  .fab-bar[data-open="true"] > button:nth-child(4) {
    animation-delay: 0ms;
  }

  .fab-bar[data-open="true"] > button:nth-child(3) {
    animation-delay: 25ms;
  }

  .fab-bar[data-open="true"] > button:nth-child(2) {
    animation-delay: 50ms;
  }

  .fab-bar[data-open="true"] > button:nth-child(1) {
    animation-delay: 75ms;
  }

  .fab-launcher-btn {
    appearance: none;
    border: none;
    width: 48px;
    height: 48px;
    border-radius: 9999px;
    background: #0284c7;
    color: #ffffff;
    font-size: 20px;
    font-weight: 700;
    line-height: 1;
    cursor: pointer;
    box-shadow: 0 6px 18px rgba(2, 132, 199, 0.35);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    user-select: none;
    -webkit-user-select: none;
    transition: background-color 200ms cubic-bezier(0.4, 0, 0.2, 1),
      transform 200ms cubic-bezier(0.4, 0, 0.2, 1),
      box-shadow 200ms cubic-bezier(0.4, 0, 0.2, 1);
  }

  .fab-launcher-btn:hover {
    background: #0369a1;
  }

  .fab-launcher-btn[aria-expanded="true"] {
    background: #334155;
    box-shadow: 0 6px 18px rgba(51, 65, 85, 0.35);
  }

  .fab-launcher-btn[aria-expanded="true"]:hover {
    background: #1e293b;
  }

  .fab-launcher-btn:focus-visible,
  .fab-bar > button:focus-visible {
    outline: 3px solid #93c5fd;
    outline-offset: 2px;
  }

  @media (prefers-reduced-motion: reduce) {
    .fab-launcher-btn,
    .fab-bar[data-open="true"] > button,
    .tab-btn {
      animation: none !important;
      transition: none !important;
    }
  }

  .fab-consult-btn {
    appearance: none;
    border: none;
    background: #0369a1;
    color: #ffffff;
    border-radius: 9999px;
    padding: 10px 14px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 6px 18px rgba(3, 105, 161, 0.35);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    user-select: none;
    -webkit-user-select: none;
  }

  .fab-consult-btn:hover:not(:disabled) {
    background: #075985;
  }

  .fab-referral-btn {
    appearance: none;
    border: none;
    background: #0f766e;
    color: #ffffff;
    border-radius: 9999px;
    padding: 10px 14px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 6px 18px rgba(15, 118, 110, 0.35);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    user-select: none;
    -webkit-user-select: none;
  }

  .fab-referral-btn:hover:not(:disabled) {
    background: #115e59;
  }

  .fab-referral-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .fab-cover-btn {
    appearance: none;
    border: none;
    background: #4f46e5;
    color: #ffffff;
    border-radius: 9999px;
    padding: 10px 16px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 6px 18px rgba(79, 70, 229, 0.35);
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .fab-cover-btn:hover:not(:disabled) {
    background: #4338ca;
  }

  .fab-cover-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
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

  .cover-sheet-section {
    padding: 10px 12px 12px;
    border-top: 1px solid #e2e8f0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: #f8fafc;
  }

  .cover-sheet-section[hidden] {
    display: none;
  }

  .cover-sheet-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .cover-sheet-title {
    font-size: 12px;
    font-weight: 700;
    color: #1e293b;
  }

  .cover-sheet-header-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .cover-sheet-subbadges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .cover-sheet-badge,
  .cover-sheet-p478-badge,
  .cover-sheet-mucb-badge,
  .consult-extract-badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 9999px;
    font-size: 11px;
    font-weight: 600;
  }

  .badge-muted {
    background: #e2e8f0;
    color: #475569;
  }

  .badge-ok {
    background: #dcfce7;
    color: #166534;
  }

  .badge-warn {
    background: #fef3c7;
    color: #92400e;
  }

  .cover-sheet-check-btn,
  .consult-extract-check-btn {
    appearance: none;
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #334155;
    border-radius: 6px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .cover-sheet-check-btn:hover:not(:disabled),
  .consult-extract-check-btn:hover:not(:disabled) {
    background: #f1f5f9;
  }

  .cover-sheet-check-btn:disabled,
  .consult-extract-check-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .cover-sheet-signer {
    font-size: 12px;
    color: #334155;
    word-break: break-word;
  }

  .cover-sheet-actions {
    display: flex;
    gap: 8px;
  }

  .cover-sheet-sign-btn {
    appearance: none;
    flex: 1;
    border: none;
    background: #4f46e5;
    color: #ffffff;
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .cover-sheet-sign-btn:hover:not(:disabled) {
    background: #4338ca;
  }

  .cover-sheet-sign-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .cover-sheet-open-btn {
    appearance: none;
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #0f172a;
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .cover-sheet-open-btn:hover:not(:disabled) {
    background: #f1f5f9;
  }

  .cover-sheet-open-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .cover-sheet-status-slot:empty {
    display: none;
  }

  .referral-section {
    padding: 10px 12px 12px;
    border-top: 1px solid #e2e8f0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: #f8fafc;
  }

  .referral-section-subtle {
    opacity: 0.88;
  }

  .referral-section-emphasized {
    background: #f0fdfa;
    border-top: 2px solid #0f766e;
  }

  .referral-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .referral-title {
    font-size: 12px;
    font-weight: 700;
    color: #1e293b;
  }

  .referral-header-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .referral-badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 9999px;
    font-size: 11px;
    font-weight: 600;
  }

  .referral-check-btn {
    appearance: none;
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #334155;
    border-radius: 6px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }

  .referral-check-btn:hover:not(:disabled) {
    background: #f1f5f9;
  }

  .referral-check-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .referral-info {
    font-size: 12px;
    color: #334155;
    word-break: break-word;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .referral-actions {
    display: flex;
    gap: 8px;
  }

  .referral-action-btn {
    appearance: none;
    flex: 1;
    border: none;
    background: #0f766e;
    color: #ffffff;
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }

  .referral-action-btn:hover:not(:disabled) {
    background: #115e59;
  }

  .referral-action-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .referral-status-slot:empty {
    display: none;
  }

  .consultation-autofill-section,
  .consultation-extract-section {
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: #ffffff;
  }

  .consultation-extract-section {
    border-top: 1px solid #e2e8f0;
    background: #f8fafc;
  }

  .consultation-section-title,
  .consult-extract-title {
    font-size: 12px;
    font-weight: 700;
    color: #1e293b;
  }

  .consultation-hint {
    font-size: 12px;
    color: #475569;
  }

  .consult-autofill-btn {
    appearance: none;
    width: 100%;
    border: none;
    background: #0284c7;
    color: #ffffff;
    border-radius: 8px;
    padding: 9px 12px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .consult-autofill-btn:hover:not(:disabled) {
    background: #0369a1;
  }

  .consult-autofill-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .consult-extract-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .consult-extract-header-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .consult-extract-info {
    font-size: 12px;
    color: #334155;
    word-break: break-word;
  }

  .consult-extract-sign-btn {
    appearance: none;
    width: 100%;
    border: none;
    background: #4f46e5;
    color: #ffffff;
    border-radius: 8px;
    padding: 9px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .consult-extract-sign-btn[hidden] {
    display: none;
  }

  .consult-extract-sign-btn:hover:not(:disabled) {
    background: #4338ca;
  }

  .consult-extract-sign-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .consult-autofill-status-slot:empty,
  .consult-extract-status-slot:empty {
    display: none;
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
 * Formats an allowed HIS web origin into a compact host label (`his.vdug.org` or `10.212.1.100`).
 *
 * @param {string | null | undefined} webOrigin
 * @returns {string}
 */
export function formatOriginHostLabel(webOrigin) {
  if (typeof webOrigin !== "string" || webOrigin.trim() === "") {
    return "";
  }
  try {
    return new URL(webOrigin.trim()).hostname || "";
  } catch {
    return "";
  }
}

/**
 * Normalizes tab names to `"discharge"` or `"consultation"`.
 *
 * @param {unknown} tabName
 * @returns {"discharge" | "consultation"}
 */
export function normalizeWidgetTab(tabName) {
  return tabName === "consultation" ? "consultation" : "discharge";
}

/**
 * Wires WAI-ARIA Tabs Pattern (`role="tablist"`, `role="tab"`, `role="tabpanel"`)
 * with roving `tabindex`, `aria-selected`, and `ArrowLeft`/`ArrowRight`/`Home`/`End` navigation.
 *
 * @param {{
 *   tabList?: Element | null,
 *   tabs: Array<{ name: string, tabEl: Element | null, panelEl: Element | null }>,
 *   initialTab?: string,
 *   onSelect?: (tabName: string, meta: { userInitiated: boolean, changed: boolean }) => void
 * }} config
 */
export function setupAriaTabs({
  tabList = null,
  tabs = [],
  initialTab = "discharge",
  onSelect = () => {},
} = {}) {
  const validTabs = tabs.filter((entry) => entry && entry.tabEl && entry.panelEl);
  if (validTabs.length === 0) {
    return {
      activate: () => {},
      getActiveTab: () => initialTab,
    };
  }

  let currentName = validTabs[0].name;
  const handledKeyEvents = new WeakSet();

  function applyState(targetName, { moveFocus = false, userInitiated = false } = {}) {
    const target = validTabs.find((entry) => entry.name === targetName) ?? validTabs[0];
    const changed = target.name !== currentName;
    currentName = target.name;

    for (const entry of validTabs) {
      const isActive = entry.name === target.name;
      entry.tabEl.setAttribute?.("aria-selected", isActive ? "true" : "false");
      entry.tabEl.setAttribute?.("tabindex", isActive ? "0" : "-1");
      entry.tabEl.className = isActive ? "tab-btn tab-btn-active" : "tab-btn";
      entry.panelEl.hidden = !isActive;
    }

    if (moveFocus) {
      target.tabEl.focus?.();
    }

    onSelect(target.name, { userInitiated, changed });
  }

  function handleTabKeydown(idx, event) {
    if (!event || typeof event.key !== "string") {
      return;
    }
    if (typeof event === "object" && handledKeyEvents.has(event)) {
      return;
    }

    let nextIdx = -1;
    if (event.key === "ArrowRight") {
      nextIdx = (idx + 1) % validTabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIdx = (idx - 1 + validTabs.length) % validTabs.length;
    } else if (event.key === "Home") {
      nextIdx = 0;
    } else if (event.key === "End") {
      nextIdx = validTabs.length - 1;
    } else {
      return;
    }

    if (typeof event === "object") {
      handledKeyEvents.add(event);
    }
    event.preventDefault?.();
    applyState(validTabs[nextIdx].name, { moveFocus: true, userInitiated: true });
  }

  validTabs.forEach((entry, idx) => {
    entry.tabEl.addEventListener?.("click", () => {
      applyState(entry.name, { moveFocus: false, userInitiated: true });
    });
    entry.tabEl.addEventListener?.("keydown", (event) => {
      handleTabKeydown(idx, event);
    });
  });

  if (tabList) {
    tabList.addEventListener?.("keydown", (event) => {
      const targetIdx = validTabs.findIndex((entry) => entry.tabEl === event?.target);
      if (targetIdx >= 0) {
        handleTabKeydown(targetIdx, event);
      }
    });
  }

  applyState(initialTab, { moveFocus: false, userInitiated: false });

  return {
    activate: (tabName, options = {}) => applyState(tabName, options),
    getActiveTab: () => currentName,
  };
}

/**
 * Computes badge/button UI descriptors for combined Cover Sheet (`P478`) + Mục B (`P116`).
 *
 * @param {object} state
 */
export function computeCoverSheetDisplay(state = {}) {
  const checked = Boolean(state.checked);
  const busy = Boolean(state.busy);
  const partial = Boolean(state.partial);
  const p478Signed = Boolean(state.coverSheet?.signed ?? state.signed);
  const hasMucB = Boolean(state.mucB?.exists);
  const mucBSigned = Boolean(state.mucB?.signed);
  const allSigned = partial
    ? false
    : state.allSigned !== undefined
      ? Boolean(state.allSigned)
      : hasMucB
        ? p478Signed && mucBSigned
        : p478Signed;

  let badgeText = "Chưa kiểm tra";
  let badgeTone = "badge-muted";
  if (allSigned) {
    badgeText = "Đã gán ký";
    badgeTone = "badge-ok";
  } else if (partial || (checked && hasMucB && p478Signed !== mucBSigned)) {
    badgeText = p478Signed && !mucBSigned ? "Thiếu Mục B (P116)" : "Thiếu P478";
    badgeTone = "badge-warn";
  } else if (checked) {
    badgeText = "Chưa gán ký";
    badgeTone = "badge-warn";
  }

  const p478Badge = p478Signed
    ? { text: "P478: Đã ký", tone: "badge-ok" }
    : checked
      ? { text: "P478: Chưa ký", tone: "badge-warn" }
      : { text: "P478: Chưa kiểm tra", tone: "badge-muted" };

  let mucBBadge;
  if (mucBSigned) {
    mucBBadge = { text: "Mục B (P116): Đã ký", tone: "badge-ok" };
  } else if (checked && !hasMucB) {
    mucBBadge = { text: "Mục B (P116): Không có", tone: "badge-muted" };
  } else if (checked) {
    mucBBadge = { text: "Mục B (P116): Chưa ký", tone: "badge-warn" };
  } else {
    mucBBadge = { text: "Mục B (P116): Chưa kiểm tra", tone: "badge-muted" };
  }

  const buttonText = busy
    ? "Đang gán ký P478 & P116..."
    : allSigned
      ? "Đã gán ký"
      : "Gán ký Tờ bìa BA + Mục B";

  return {
    allSigned,
    badgeText,
    badgeTone,
    p478Badge,
    mucBBadge,
    buttonText,
  };
}

/**
 * Computes UI descriptors for the conditional `Trích biên bản hội chẩn (P205)` card.
 *
 * @param {object} state
 */
export function computeConsultationExtractDisplay(state = {}) {
  const canSign = state.hasUnsignedExtract === true;
  const busy = Boolean(state.busy);

  if (state.loading) {
    return {
      canSign,
      busy,
      badgeText: "Đang kiểm tra...",
      badgeTone: "badge-muted",
      infoText: "Đang kiểm tra Biên bản hội chẩn...",
      buttonText: "Gán ký Trích biên bản hội chẩn",
    };
  }

  if (state.checked && state.hasConsultations === false) {
    return {
      canSign: false,
      busy,
      badgeText: "Chưa có BBHC",
      badgeTone: "badge-muted",
      infoText: "Chưa có Biên bản hội chẩn",
      buttonText: "Gán ký Trích biên bản hội chẩn",
    };
  }

  if (state.hasConsultations === true && canSign) {
    const targetId = state.targetConsultation?.id;
    return {
      canSign: true,
      busy,
      badgeText: "Chưa gán ký",
      badgeTone: "badge-warn",
      infoText: targetId
        ? `Biên bản #${targetId} chưa gán ký Trích BBHC (P205)`
        : "Có Biên bản chưa gán ký Trích BBHC (P205)",
      buttonText: busy ? "Đang gán ký P205..." : "Gán ký Trích biên bản hội chẩn",
    };
  }

  if (state.hasConsultations === true && state.hasUnsignedExtract === false) {
    const signer = state.latestConsultation?.signerName || state.signerName || null;
    return {
      canSign: false,
      busy,
      badgeText: "Đã gán ký",
      badgeTone: "badge-ok",
      infoText: signer
        ? `Đã gán ký Trích BBHC (P205) — ${signer}`
        : "Đã gán ký Trích BBHC (P205)",
      buttonText: "Gán ký Trích biên bản hội chẩn",
    };
  }

  if (state.checked && state.error) {
    return {
      canSign,
      busy,
      badgeText: "Lỗi kiểm tra",
      badgeTone: "badge-warn",
      infoText: "Không thể kiểm tra trạng thái Biên bản hội chẩn (P205).",
      buttonText: busy ? "Đang gán ký P205..." : "Gán ký Trích biên bản hội chẩn",
    };
  }

  return {
    canSign,
    busy,
    badgeText: "Chưa kiểm tra",
    badgeTone: "badge-muted",
    infoText: "Chưa kiểm tra Biên bản hội chẩn (P205)",
    buttonText: busy ? "Đang gán ký P205..." : "Gán ký Trích biên bản hội chẩn",
  };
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

function isHiddenAddressNode(node) {
  if (!node || typeof node !== "object") {
    return true;
  }
  if (node.id === WIDGET_ROOT_ID || node.id === CONFLICT_ROOT_ID) {
    return true;
  }
  const tag = typeof node.tagName === "string" ? node.tagName.toUpperCase() : "";
  if (SKIP_ADDRESS_TAGS.has(tag)) {
    return true;
  }
  if (node.hidden === true) {
    return true;
  }
  if (node.style?.display === "none" || node.style?.visibility === "hidden") {
    return true;
  }
  if (typeof node.getAttribute === "function" && node.getAttribute("aria-hidden") === "true") {
    return true;
  }
  return false;
}

function collectVisibleAddressText(node, chunks) {
  if (!node) {
    return;
  }
  if (node.nodeType === 3) {
    const val = node.nodeValue ?? node.textContent ?? "";
    if (val) {
      chunks.push(val);
    }
    return;
  }
  if (isHiddenAddressNode(node)) {
    return;
  }

  const tag = typeof node.tagName === "string" ? node.tagName.toUpperCase() : "";
  const isBlock = BLOCK_ADDRESS_TAGS.has(tag);
  if (isBlock) {
    chunks.push("\n");
  }

  const childNodes = node.childNodes;
  if (childNodes && childNodes.length > 0) {
    for (let i = 0; i < childNodes.length; i += 1) {
      collectVisibleAddressText(childNodes[i], chunks);
    }
  } else if (Array.isArray(node.children) && node.children.length > 0) {
    for (let i = 0; i < node.children.length; i += 1) {
      collectVisibleAddressText(node.children[i], chunks);
      chunks.push(" ");
    }
  } else if (typeof node.textContent === "string" && node.textContent) {
    chunks.push(node.textContent);
  }

  if (isBlock) {
    chunks.push("\n");
  }
}

function cleanExtractedAddress(rawCandidate) {
  if (typeof rawCandidate !== "string") {
    return null;
  }
  let cleaned = rawCandidate
    .split(/\t+/)[0]
    .split(/\s*\|\s*/)[0]
    .replace(/\s+-\s+[^:\n]{1,40}:.*$/, "");
  cleaned = cleaned.replace(/[\s\u00a0]+/g, " ").trim();
  cleaned = cleaned.replace(/[\s\-–|]+$/, "").trim();
  if (!cleaned || /^[-–]+$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Extracts patient address (`- Địa chỉ: ...` / `Địa chỉ: ...`) from visible HIS page DOM
 * without issuing any background API calls or reading extension shadow hosts.
 *
 * @param {Document} [doc]
 * @returns {string | null}
 */
export function extractPatientAddressFromDocument(doc = globalThis.document) {
  const root = doc?.body ?? doc?.documentElement;
  if (!root) {
    return null;
  }

  const chunks = [];
  collectVisibleAddressText(root, chunks);
  const fullText = chunks.join("");
  if (!fullText) {
    return null;
  }

  const lines = fullText.split(/[\r\n]+/);
  for (const line of lines) {
    const match = line.match(/(?:^|[\s\-•|])Địa chỉ\s*:\s*([^\n\r]+)/i);
    if (!match) {
      continue;
    }
    const candidate = cleanExtractedAddress(match[1]);
    if (candidate) {
      return candidate;
    }
  }

  return null;
}

function isNodeInside(node, ancestor) {
  let cursor = node;
  while (cursor) {
    if (cursor === ancestor) {
      return true;
    }
    cursor = cursor.parentNode ?? null;
  }
  return false;
}

/**
 * Creates the Shadow DOM floating Speed Dial launcher and 2-Tab WAI-ARIA card widget.
 *
 * @param {object} [options]
 */
export function createFloatingWidget({
  doc = globalThis.document,
  initialTemplateCase = TEMPLATE_CASES.LUNG,
  initialDischargeMode = DISCHARGE_MODES.RA_VIEN,
  onFetch = () => {},
  onCopy = () => false,
  onAutofill = () => {},
  onTemplateChange = () => {},
  onDischargeModeChange = () => {},
  onSignCoverSheet = () => {},
  onCheckCoverSheetStatus = () => {},
  onOpenCoverSheet = () => {},
  onCreateAndSignReferral = () => {},
  onCheckReferralStatus = () => {},
  onOpenWidget = () => {},
  onTabChange = () => {},
  onCheckConsultationStatus = () => {},
  onRunConsultationAutofill = () => {},
  onSignConsultationExtract = () => {},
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
  const titleWrap = createEl(doc, "div", "card-title-wrap");
  const title = createEl(doc, "h2", "card-title", "Hỗ trợ HIS");
  const originChip = createEl(doc, "span", "origin-chip", "");
  originChip.hidden = true;
  titleWrap.appendChild(title);
  titleWrap.appendChild(originChip);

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
  header.appendChild(titleWrap);
  header.appendChild(headerActions);

  // WAI-ARIA 2-Tab switcher inside the same Shadow Root
  const tabList = createEl(doc, "div", "tab-list");
  tabList.setAttribute?.("role", "tablist");
  tabList.setAttribute?.("aria-label", "Chức năng hỗ trợ HIS");

  const tabDischargeBtn = createEl(doc, "button", "tab-btn", "Ra viện + Chuyển tuyến");
  tabDischargeBtn.type = "button";
  tabDischargeBtn.id = "tab-discharge";
  tabDischargeBtn.setAttribute?.("role", "tab");
  tabDischargeBtn.setAttribute?.("aria-controls", "panel-discharge");
  tabDischargeBtn.setAttribute?.("aria-selected", "true");
  tabDischargeBtn.setAttribute?.("tabindex", "0");

  const tabConsultationBtn = createEl(doc, "button", "tab-btn", "Làm Hội chẩn");
  tabConsultationBtn.type = "button";
  tabConsultationBtn.id = "tab-consultation";
  tabConsultationBtn.setAttribute?.("role", "tab");
  tabConsultationBtn.setAttribute?.("aria-controls", "panel-consultation");
  tabConsultationBtn.setAttribute?.("aria-selected", "false");
  tabConsultationBtn.setAttribute?.("tabindex", "-1");

  tabList.appendChild(tabDischargeBtn);
  tabList.appendChild(tabConsultationBtn);

  // Tab Panel 1: Ra viện + Chuyển tuyến
  const panelDischarge = createEl(doc, "section", "tab-panel");
  panelDischarge.id = "panel-discharge";
  panelDischarge.setAttribute?.("role", "tabpanel");
  panelDischarge.setAttribute?.("aria-labelledby", "tab-discharge");

  const patientAddressSection = createEl(doc, "div", "patient-address-section");
  const patientAddressHeader = createEl(doc, "div", "patient-address-header");
  patientAddressHeader.appendChild(
    createEl(doc, "span", "patient-address-label", "Địa chỉ bệnh nhân")
  );
  const addressCopyBtn = createEl(doc, "button", "address-copy-btn", "Copy");
  addressCopyBtn.type = "button";
  addressCopyBtn.disabled = true;
  patientAddressHeader.appendChild(addressCopyBtn);
  const patientAddressValue = createEl(
    doc,
    "div",
    "patient-address-value field-muted",
    "Chưa tải địa chỉ"
  );
  patientAddressSection.appendChild(patientAddressHeader);
  patientAddressSection.appendChild(patientAddressValue);

  const cardBody = createEl(doc, "div", "card-body");

  const coverSheetSection = createEl(doc, "div", "cover-sheet-section");
  const coverSheetHeader = createEl(doc, "div", "cover-sheet-header");
  const coverSheetTitle = createEl(
    doc,
    "span",
    "cover-sheet-title",
    "Tờ bìa BA (P478) & Mục B (P116)"
  );
  const coverSheetHeaderRight = createEl(doc, "div", "cover-sheet-header-right");
  const coverSheetBadge = createEl(doc, "span", "cover-sheet-badge badge-muted", "Chưa kiểm tra");
  const coverSheetCheckBtn = createEl(doc, "button", "cover-sheet-check-btn", "Kiểm tra");
  coverSheetCheckBtn.type = "button";
  coverSheetHeaderRight.appendChild(coverSheetBadge);
  coverSheetHeaderRight.appendChild(coverSheetCheckBtn);
  coverSheetHeader.appendChild(coverSheetTitle);
  coverSheetHeader.appendChild(coverSheetHeaderRight);

  const coverSheetSubBadges = createEl(doc, "div", "cover-sheet-subbadges");
  const coverSheetP478Badge = createEl(
    doc,
    "span",
    "cover-sheet-p478-badge badge-muted",
    "P478: Chưa kiểm tra"
  );
  const coverSheetMucBBadge = createEl(
    doc,
    "span",
    "cover-sheet-mucb-badge badge-muted",
    "Mục B (P116): Chưa kiểm tra"
  );
  coverSheetSubBadges.appendChild(coverSheetP478Badge);
  coverSheetSubBadges.appendChild(coverSheetMucBBadge);

  const coverSheetSigner = createEl(
    doc,
    "div",
    "cover-sheet-signer",
    "Người ký: Tài khoản HIS đang đăng nhập"
  );

  const coverSheetActions = createEl(doc, "div", "cover-sheet-actions");
  const coverSheetSignBtn = createEl(
    doc,
    "button",
    "cover-sheet-sign-btn",
    "Gán ký Tờ bìa BA + Mục B"
  );
  coverSheetSignBtn.type = "button";
  const coverSheetOpenBtn = createEl(doc, "button", "cover-sheet-open-btn", "Mở Tờ bìa BA");
  coverSheetOpenBtn.type = "button";
  coverSheetActions.appendChild(coverSheetSignBtn);
  coverSheetActions.appendChild(coverSheetOpenBtn);

  const coverSheetStatusSlot = createEl(doc, "div", "cover-sheet-status-slot");
  coverSheetStatusSlot.setAttribute?.("aria-live", "polite");

  coverSheetSection.appendChild(coverSheetHeader);
  coverSheetSection.appendChild(coverSheetSubBadges);
  coverSheetSection.appendChild(coverSheetSigner);
  coverSheetSection.appendChild(coverSheetActions);
  coverSheetSection.appendChild(coverSheetStatusSlot);

  const referralSection = createEl(doc, "div", "referral-section referral-section-subtle");
  const referralHeader = createEl(doc, "div", "referral-header");
  const referralTitle = createEl(doc, "span", "referral-title", "Giấy chuyển tuyến (P054)");
  const referralHeaderRight = createEl(doc, "div", "referral-header-right");
  const referralBadge = createEl(doc, "span", "referral-badge badge-muted", "Chưa kiểm tra");
  const referralCheckBtn = createEl(doc, "button", "referral-check-btn", "Kiểm tra");
  referralCheckBtn.type = "button";
  referralHeaderRight.appendChild(referralBadge);
  referralHeaderRight.appendChild(referralCheckBtn);
  referralHeader.appendChild(referralTitle);
  referralHeader.appendChild(referralHeaderRight);

  const referralInfo = createEl(
    doc,
    "div",
    "referral-info",
    "Chưa có thông tin giấy chuyển tuyến"
  );

  const referralActions = createEl(doc, "div", "referral-actions");
  const referralActionBtn = createEl(
    doc,
    "button",
    "referral-action-btn",
    "Tạo & Ký Giấy chuyển tuyến"
  );
  referralActionBtn.type = "button";
  referralActions.appendChild(referralActionBtn);

  const referralStatusSlot = createEl(doc, "div", "referral-status-slot");
  referralStatusSlot.setAttribute?.("aria-live", "polite");

  referralSection.appendChild(referralHeader);
  referralSection.appendChild(referralInfo);
  referralSection.appendChild(referralActions);
  referralSection.appendChild(referralStatusSlot);

  panelDischarge.appendChild(patientAddressSection);
  panelDischarge.appendChild(cardBody);
  panelDischarge.appendChild(coverSheetSection);
  panelDischarge.appendChild(referralSection);

  // Tab Panel 2: Làm Hội chẩn
  const panelConsultation = createEl(doc, "section", "tab-panel");
  panelConsultation.id = "panel-consultation";
  panelConsultation.setAttribute?.("role", "tabpanel");
  panelConsultation.setAttribute?.("aria-labelledby", "tab-consultation");
  panelConsultation.hidden = true;

  const consultAutofillSection = createEl(doc, "div", "consultation-autofill-section");
  consultAutofillSection.appendChild(
    createEl(doc, "div", "consultation-section-title", "Biên bản Hội chẩn")
  );
  consultAutofillSection.appendChild(
    createEl(
      doc,
      "div",
      "consultation-hint",
      "Điền thông tin Hội chẩn (không tự bấm Lưu)"
    )
  );
  const consultAutofillBtn = createEl(
    doc,
    "button",
    "consult-autofill-btn",
    "Điền thông tin Hội chẩn"
  );
  consultAutofillBtn.type = "button";
  const consultAutofillStatusSlot = createEl(doc, "div", "consult-autofill-status-slot");
  consultAutofillStatusSlot.setAttribute?.("aria-live", "polite");
  consultAutofillSection.appendChild(consultAutofillBtn);
  consultAutofillSection.appendChild(consultAutofillStatusSlot);

  const consultExtractSection = createEl(doc, "div", "consultation-extract-section");
  const consultExtractHeader = createEl(doc, "div", "consult-extract-header");
  consultExtractHeader.appendChild(
    createEl(doc, "span", "consult-extract-title", "Trích biên bản hội chẩn (P205)")
  );
  const consultExtractHeaderRight = createEl(doc, "div", "consult-extract-header-right");
  const consultExtractBadge = createEl(
    doc,
    "span",
    "consult-extract-badge badge-muted",
    "Chưa kiểm tra"
  );
  const consultExtractCheckBtn = createEl(doc, "button", "consult-extract-check-btn", "Kiểm tra");
  consultExtractCheckBtn.type = "button";
  consultExtractHeaderRight.appendChild(consultExtractBadge);
  consultExtractHeaderRight.appendChild(consultExtractCheckBtn);
  consultExtractHeader.appendChild(consultExtractHeaderRight);

  const consultExtractInfo = createEl(
    doc,
    "div",
    "consult-extract-info",
    "Chưa kiểm tra Biên bản hội chẩn (P205)"
  );
  const consultExtractSignBtn = createEl(
    doc,
    "button",
    "consult-extract-sign-btn",
    "Gán ký Trích biên bản hội chẩn"
  );
  consultExtractSignBtn.type = "button";
  consultExtractSignBtn.hidden = true;
  consultExtractSignBtn.disabled = true;

  const consultExtractStatusSlot = createEl(doc, "div", "consult-extract-status-slot");
  consultExtractStatusSlot.setAttribute?.("aria-live", "polite");

  consultExtractSection.appendChild(consultExtractHeader);
  consultExtractSection.appendChild(consultExtractInfo);
  consultExtractSection.appendChild(consultExtractSignBtn);
  consultExtractSection.appendChild(consultExtractStatusSlot);

  panelConsultation.appendChild(consultAutofillSection);
  panelConsultation.appendChild(consultExtractSection);

  card.appendChild(header);
  card.appendChild(tabList);
  card.appendChild(panelDischarge);
  card.appendChild(panelConsultation);

  const fabBar = createEl(doc, "div", "fab-bar");
  fabBar.id = "his-fab-speed-dial-menu";
  fabBar.setAttribute?.("role", "menu");
  fabBar.setAttribute?.("aria-label", "Công cụ nhanh HIS");

  const fabConsultBtn = createEl(doc, "button", "fab-consult-btn", "Làm Hội chẩn");
  fabConsultBtn.type = "button";
  fabConsultBtn.setAttribute?.("role", "menuitem");

  const fabReferralBtn = createEl(doc, "button", "fab-referral-btn", "Tạo & Ký Chuyển tuyến");
  fabReferralBtn.type = "button";
  fabReferralBtn.setAttribute?.("role", "menuitem");

  const fabCoverBtn = createEl(doc, "button", "fab-cover-btn", "Gán ký Tờ bìa");
  fabCoverBtn.type = "button";
  fabCoverBtn.setAttribute?.("role", "menuitem");

  const fabBtn = createEl(doc, "button", "fab-btn", "PT mới nhất");
  fabBtn.type = "button";
  fabBtn.setAttribute?.("role", "menuitem");

  fabBar.appendChild(fabConsultBtn);
  fabBar.appendChild(fabReferralBtn);
  fabBar.appendChild(fabCoverBtn);
  fabBar.appendChild(fabBtn);

  const fabLauncherBtn = createEl(doc, "button", "fab-launcher-btn", "☰");
  fabLauncherBtn.type = "button";
  fabLauncherBtn.setAttribute?.("aria-haspopup", "menu");
  fabLauncherBtn.setAttribute?.("aria-controls", "his-fab-speed-dial-menu");

  shell.appendChild(card);
  shell.appendChild(fabBar);
  shell.appendChild(fabLauncherBtn);
  shadowRoot.appendChild(shell);

  const container = doc.body ?? doc.documentElement;
  container.appendChild(host);

  let currentPatientId = null;
  let currentConsultationId = null;
  let currentRouteType = null;
  let currentWebOrigin = null;
  let routeSessionKey = null;
  let userPinnedTab = false;
  let currentState = "idle"; // "idle" | "loading" | "success" | "error"
  let currentData = null;
  let patientAddress = null;
  let speedDialOpen = false;
  let defaultTemplateCase = normalizeTemplateCase(initialTemplateCase);
  let activeTemplateCase = defaultTemplateCase;
  let activeDischargeMode = normalizeDischargeMode(initialDischargeMode);
  let isAutofillBusy = false;
  let isConsultationBusy = false;
  let lungToggleBtn = null;
  let coToggleBtn = null;
  let raVienModeBtn = null;
  let chuyenTuyenModeBtn = null;
  let autofillBtn = null;
  let autofillStatusSlot = null;
  const feedbackTimers = new Set();

  function createDefaultCoverSheetState() {
    return {
      checked: false,
      busy: false,
      signed: false,
      allSigned: false,
      partial: false,
      signerName: null,
      currentSigner: null,
      editorUrl: null,
      coverSheet: null,
      mucB: null,
      statusType: null,
      statusMessage: null,
    };
  }

  function createDefaultReferralState() {
    return {
      checked: false,
      busy: false,
      hasExistingReferral: false,
      signed: false,
      soPhieu: null,
      hospitalName: null,
      signerName: null,
      statusType: null,
      statusMessage: null,
    };
  }

  function createDefaultConsultationExtractState() {
    return {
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
      statusType: null,
      statusMessage: null,
    };
  }

  let coverSheetState = createDefaultCoverSheetState();
  let referralState = createDefaultReferralState();
  let consultationExtractState = createDefaultConsultationExtractState();

  const ariaTabs = setupAriaTabs({
    tabList,
    tabs: [
      { name: "discharge", tabEl: tabDischargeBtn, panelEl: panelDischarge },
      { name: "consultation", tabEl: tabConsultationBtn, panelEl: panelConsultation },
    ],
    initialTab: "discharge",
    onSelect: (tabName, { userInitiated, changed }) => {
      if (userInitiated) {
        userPinnedTab = true;
      }
      if (userInitiated || (changed && !card.hidden)) {
        onTabChange(tabName);
      }
    },
  });

  function syncOriginChipUI() {
    const label = formatOriginHostLabel(currentWebOrigin);
    originChip.textContent = label;
    originChip.hidden = !label;
  }

  function syncSpeedDialUI() {
    fabBar.hidden = !speedDialOpen;
    fabBar.setAttribute?.("data-open", speedDialOpen ? "true" : "false");
    fabLauncherBtn.setAttribute?.("aria-expanded", speedDialOpen ? "true" : "false");
    const label = speedDialOpen ? "Thu gọn công cụ HIS" : "Mở công cụ HIS";
    fabLauncherBtn.setAttribute?.("aria-label", label);
    fabLauncherBtn.title = label;
    fabLauncherBtn.textContent = speedDialOpen ? "✕" : "☰";
    const itemTabIndex = speedDialOpen ? "0" : "-1";
    fabConsultBtn.setAttribute?.("tabindex", itemTabIndex);
    fabReferralBtn.setAttribute?.("tabindex", itemTabIndex);
    fabCoverBtn.setAttribute?.("tabindex", itemTabIndex);
    fabBtn.setAttribute?.("tabindex", itemTabIndex);
  }

  function syncPatientAddressUI() {
    const hasAddress = Boolean(patientAddress);
    patientAddressValue.textContent = hasAddress ? patientAddress : "Chưa tải địa chỉ";
    patientAddressValue.className = hasAddress
      ? "patient-address-value"
      : "patient-address-value field-muted";
    addressCopyBtn.disabled = !hasAddress;
  }

  function syncReferralUI() {
    if (referralState.signed) {
      referralBadge.textContent = "Đã gán ký";
      referralBadge.className = "referral-badge badge-ok";
    } else if (referralState.checked && referralState.hasExistingReferral) {
      referralBadge.textContent = "Đã tạo - Chưa ký";
      referralBadge.className = "referral-badge badge-warn";
    } else if (referralState.checked) {
      referralBadge.textContent = "Chưa tạo";
      referralBadge.className = "referral-badge badge-muted";
    } else {
      referralBadge.textContent = "Chưa kiểm tra";
      referralBadge.className = "referral-badge badge-muted";
    }

    referralSection.className =
      activeDischargeMode === DISCHARGE_MODES.CHUYEN_TUYEN
        ? "referral-section referral-section-emphasized"
        : "referral-section referral-section-subtle";

    clearElement(referralInfo);
    const hasReferralDetails = Boolean(
      referralState.hasExistingReferral ||
        referralState.soPhieu ||
        referralState.hospitalName ||
        referralState.signerName
    );
    if (hasReferralDetails) {
      referralInfo.appendChild(
        createEl(doc, "div", null, `Số phiếu: ${referralState.soPhieu || "Chưa có"}`)
      );
      referralInfo.appendChild(
        createEl(
          doc,
          "div",
          null,
          `Viện chuyển đến: ${referralState.hospitalName || "Chưa có"}`
        )
      );
      referralInfo.appendChild(
        createEl(
          doc,
          "div",
          null,
          `Người ký KCV: ${referralState.signerName || "Theo cài đặt (KCV 2202)"}`
        )
      );
    } else {
      referralInfo.textContent = "Chưa có thông tin giấy chuyển tuyến";
    }

    const hasPatient = Boolean(currentPatientId);
    const signDisabled = !hasPatient || referralState.busy || referralState.signed;
    fabReferralBtn.disabled = signDisabled;
    referralActionBtn.disabled = signDisabled;
    referralCheckBtn.disabled = !hasPatient || referralState.busy;

    if (referralState.busy) {
      fabReferralBtn.textContent = "Đang tạo & ký...";
      referralActionBtn.textContent = "Đang tạo & ký...";
    } else if (referralState.signed) {
      fabReferralBtn.textContent = "Đã gán ký";
      referralActionBtn.textContent = "Đã gán ký";
    } else {
      fabReferralBtn.textContent = "Tạo & Ký Chuyển tuyến";
      referralActionBtn.textContent = "Tạo & Ký Giấy chuyển tuyến";
    }

    renderStatusInto(
      referralStatusSlot,
      referralState.statusMessage
        ? {
            type: referralState.statusType || "info",
            message: referralState.statusMessage,
          }
        : null
    );
  }

  function syncCoverSheetUI() {
    const display = computeCoverSheetDisplay(coverSheetState);
    coverSheetBadge.textContent = display.badgeText;
    coverSheetBadge.className = `cover-sheet-badge ${display.badgeTone}`;

    coverSheetP478Badge.textContent = display.p478Badge.text;
    coverSheetP478Badge.className = `cover-sheet-p478-badge ${display.p478Badge.tone}`;

    coverSheetMucBBadge.textContent = display.mucBBadge.text;
    coverSheetMucBBadge.className = `cover-sheet-mucb-badge ${display.mucBBadge.tone}`;

    const displaySigner =
      display.allSigned && coverSheetState.signerName
        ? coverSheetState.signerName
        : coverSheetState.currentSigner?.displayLabel || "Tài khoản HIS đang đăng nhập";
    coverSheetSigner.textContent = `Người ký: ${displaySigner}`;

    const hasPatient = Boolean(currentPatientId);
    const signDisabled = !hasPatient || coverSheetState.busy || display.allSigned;
    fabCoverBtn.disabled = signDisabled;
    coverSheetSignBtn.disabled = signDisabled;
    coverSheetCheckBtn.disabled = !hasPatient || coverSheetState.busy;
    coverSheetOpenBtn.disabled = !hasPatient;

    if (coverSheetState.busy) {
      fabCoverBtn.textContent = "Đang gán ký...";
    } else if (display.allSigned) {
      fabCoverBtn.textContent = "Đã gán ký";
    } else {
      fabCoverBtn.textContent = "Gán ký Tờ bìa";
    }
    coverSheetSignBtn.textContent = display.buttonText;

    renderStatusInto(
      coverSheetStatusSlot,
      coverSheetState.statusMessage
        ? {
            type: coverSheetState.statusType || "info",
            message: coverSheetState.statusMessage,
          }
        : null
    );
  }

  function syncConsultationUI() {
    const hasContext = Boolean(currentPatientId || currentConsultationId);
    consultAutofillBtn.disabled = !hasContext || isConsultationBusy;
    consultAutofillBtn.textContent = isConsultationBusy
      ? "Đang điền Hội chẩn..."
      : "Điền thông tin Hội chẩn";
  }

  function syncConsultationExtractUI() {
    const display = computeConsultationExtractDisplay(consultationExtractState);
    consultExtractBadge.textContent = display.badgeText;
    consultExtractBadge.className = `consult-extract-badge ${display.badgeTone}`;
    consultExtractInfo.textContent = display.infoText;

    const hasContext = Boolean(currentPatientId || currentConsultationId);
    consultExtractCheckBtn.disabled =
      !hasContext || Boolean(consultationExtractState.loading) || display.busy;

    consultExtractSignBtn.hidden = !display.canSign;
    consultExtractSignBtn.disabled = !display.canSign || display.busy;
    consultExtractSignBtn.textContent = display.buttonText;

    const statusPayload = consultationExtractState.statusMessage
      ? {
          type: consultationExtractState.statusType || "info",
          message: consultationExtractState.statusMessage,
        }
      : consultationExtractState.error
        ? {
            type: "error",
            message: consultationExtractState.error,
          }
        : null;
    renderStatusInto(consultExtractStatusSlot, statusPayload);
  }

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
    raVienModeBtn = null;
    chuyenTuyenModeBtn = null;
    autofillBtn = null;
    autofillStatusSlot = null;
    clearElement(cardBody);
  }

  function syncToggleButtons() {
    if (lungToggleBtn && coToggleBtn) {
      const isLung = activeTemplateCase === TEMPLATE_CASES.LUNG;
      lungToggleBtn.setAttribute?.("aria-pressed", isLung ? "true" : "false");
      coToggleBtn.setAttribute?.("aria-pressed", isLung ? "false" : "true");
      lungToggleBtn.className = isLung ? "toggle-btn toggle-btn-active" : "toggle-btn";
      coToggleBtn.className = isLung ? "toggle-btn" : "toggle-btn toggle-btn-active";
      lungToggleBtn.disabled = isAutofillBusy;
      coToggleBtn.disabled = isAutofillBusy;
    }
    if (raVienModeBtn && chuyenTuyenModeBtn) {
      const isRaVien = activeDischargeMode === DISCHARGE_MODES.RA_VIEN;
      raVienModeBtn.setAttribute?.("aria-pressed", isRaVien ? "true" : "false");
      chuyenTuyenModeBtn.setAttribute?.("aria-pressed", isRaVien ? "false" : "true");
      raVienModeBtn.className = isRaVien ? "toggle-btn toggle-btn-active" : "toggle-btn";
      chuyenTuyenModeBtn.className = isRaVien ? "toggle-btn" : "toggle-btn toggle-btn-active";
      raVienModeBtn.disabled = isAutofillBusy;
      chuyenTuyenModeBtn.disabled = isAutofillBusy;
    }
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

  function openCardWithIdleHint() {
    if (!currentPatientId) {
      return;
    }
    card.hidden = false;
    if (currentState === "idle") {
      clearBody();
      cardBody.appendChild(
        createEl(
          doc,
          "div",
          "status-box status-info",
          "Bấm 'PT mới nhất' nếu cần xem Phiếu phẫu thuật (P114)."
        )
      );
    }
  }

  function openCardForCoverSheet() {
    ariaTabs.activate("discharge", { moveFocus: false, userInitiated: false });
    openCardWithIdleHint();
  }

  function openCardForReferral() {
    ariaTabs.activate("discharge", { moveFocus: false, userInitiated: false });
    openCardWithIdleHint();
  }

  function openCardForConsultation() {
    if (!currentPatientId && !currentConsultationId) {
      return;
    }
    card.hidden = false;
    ariaTabs.activate("consultation", { moveFocus: false, userInitiated: true });
    onOpenWidget("consultation");
  }

  fabBtn.addEventListener("click", () => {
    if (!currentPatientId) {
      return;
    }
    const wasConsultation = ariaTabs.getActiveTab() === "consultation";
    ariaTabs.activate("discharge", { moveFocus: false, userInitiated: true });
    if (currentState === "success" && !card.hidden && !wasConsultation) {
      card.hidden = true;
      return;
    }
    if (currentState === "success" && card.hidden) {
      card.hidden = false;
      return;
    }
    if (currentState === "success" && wasConsultation) {
      card.hidden = false;
      return;
    }
    triggerFetch();
  });

  fabConsultBtn.addEventListener("click", () => {
    openCardForConsultation();
  });

  attachCopyFeedback(addressCopyBtn, () => patientAddress ?? "");

  fabReferralBtn.addEventListener("click", () => {
    if (!currentPatientId || referralState.busy || referralState.signed) {
      return;
    }
    userPinnedTab = true;
    openCardForReferral();
    onCreateAndSignReferral(currentPatientId);
  });

  referralActionBtn.addEventListener("click", () => {
    if (!currentPatientId || referralState.busy || referralState.signed) {
      return;
    }
    onCreateAndSignReferral(currentPatientId);
  });

  referralCheckBtn.addEventListener("click", () => {
    if (!currentPatientId || referralState.busy) {
      return;
    }
    onCheckReferralStatus(currentPatientId);
  });

  fabCoverBtn.addEventListener("click", () => {
    if (!currentPatientId || coverSheetState.busy || computeCoverSheetDisplay(coverSheetState).allSigned) {
      return;
    }
    userPinnedTab = true;
    openCardForCoverSheet();
    onSignCoverSheet(currentPatientId);
  });

  coverSheetSignBtn.addEventListener("click", () => {
    if (!currentPatientId || coverSheetState.busy || computeCoverSheetDisplay(coverSheetState).allSigned) {
      return;
    }
    onSignCoverSheet(currentPatientId);
  });

  coverSheetCheckBtn.addEventListener("click", () => {
    if (!currentPatientId || coverSheetState.busy) {
      return;
    }
    onCheckCoverSheetStatus(currentPatientId);
  });

  coverSheetOpenBtn.addEventListener("click", () => {
    if (!currentPatientId) {
      return;
    }
    const url =
      coverSheetState.editorUrl ||
      buildCoverSheetEditorUrl(currentPatientId, null, currentWebOrigin || undefined);
    onOpenCoverSheet(url);
  });

  consultAutofillBtn.addEventListener("click", () => {
    if (isConsultationBusy || (!currentPatientId && !currentConsultationId)) {
      return;
    }
    onRunConsultationAutofill();
  });

  consultExtractCheckBtn.addEventListener("click", () => {
    if (
      consultationExtractState.loading ||
      consultationExtractState.busy ||
      (!currentPatientId && !currentConsultationId)
    ) {
      return;
    }
    onCheckConsultationStatus(currentPatientId);
  });

  consultExtractSignBtn.addEventListener("click", () => {
    if (
      consultationExtractState.hasUnsignedExtract !== true ||
      consultationExtractState.busy ||
      (!currentPatientId && !currentConsultationId)
    ) {
      return;
    }
    const targetId =
      consultationExtractState.targetConsultation?.id ?? currentConsultationId ?? null;
    onSignConsultationExtract(targetId);
  });

  refreshBtn.addEventListener("click", () => {
    if (ariaTabs.getActiveTab() === "consultation") {
      onCheckConsultationStatus(currentPatientId);
      return;
    }
    triggerFetch();
  });

  fabLauncherBtn.addEventListener("click", () => {
    speedDialOpen = !speedDialOpen;
    syncSpeedDialUI();
    if (speedDialOpen) {
      onOpenWidget(ariaTabs.getActiveTab());
    }
  });

  shell.addEventListener("keydown", (event) => {
    if (event?.key !== "Escape") {
      return;
    }
    const path = typeof event?.composedPath === "function" ? event.composedPath() : null;
    const insideCard = path ? path.includes(card) : isNodeInside(event?.target, card);
    if (!speedDialOpen && card.hidden && !insideCard) {
      return;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    if (speedDialOpen) {
      speedDialOpen = false;
      syncSpeedDialUI();
      fabLauncherBtn.focus?.();
      return;
    }
    if (!card.hidden) {
      card.hidden = true;
      fabLauncherBtn.focus?.();
    }
  });

  closeBtn.addEventListener("click", () => {
    card.hidden = true;
  });

  function resetConsultationUIState() {
    isConsultationBusy = false;
    consultationExtractState = createDefaultConsultationExtractState();
    renderStatusInto(consultAutofillStatusSlot, null);
    syncConsultationUI();
    syncConsultationExtractUI();
  }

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
      patientAddress = null;
      speedDialOpen = false;
      isAutofillBusy = false;
      activeTemplateCase = defaultTemplateCase;
      activeDischargeMode = DISCHARGE_MODES.RA_VIEN;
      coverSheetState = createDefaultCoverSheetState();
      referralState = createDefaultReferralState();
      addressCopyBtn.textContent = "Copy";
      refreshBtn.disabled = false;
      if (!currentConsultationId) {
        card.hidden = true;
        clearBody();
        resetConsultationUIState();
      }
      if (!currentRouteType && !userPinnedTab) {
        ariaTabs.activate("discharge", { moveFocus: false, userInitiated: false });
      }
      syncSpeedDialUI();
      syncPatientAddressUI();
      syncCoverSheetUI();
      syncReferralUI();
      syncConsultationUI();
      syncConsultationExtractUI();
    }
    host.hidden = false;
  }

  function setRouteContext(routeContext = {}) {
    const nextRouteType = routeContext?.routeType ?? null;
    const nextWebOrigin = routeContext?.webOrigin ?? null;
    const nextPatientId = routeContext?.patientId ? String(routeContext.patientId) : null;
    const nextConsultationId = routeContext?.consultationId
      ? String(routeContext.consultationId)
      : null;

    currentWebOrigin = nextWebOrigin;
    currentRouteType = nextRouteType;
    currentConsultationId = nextConsultationId;
    syncOriginChipUI();

    const nextSessionKey = nextConsultationId
      ? `c:${nextConsultationId}`
      : nextRouteType === "consultation_create"
        ? `cc:${nextPatientId ?? "none"}`
        : nextPatientId
          ? `p:${nextPatientId}`
          : null;

    const sessionChanged = nextSessionKey !== routeSessionKey;
    if (sessionChanged) {
      routeSessionKey = nextSessionKey;
      userPinnedTab = false;
      resetConsultationUIState();
    }

    if (nextRouteType === "consultation_create" || nextRouteType === "consultation_detail") {
      host.hidden = false;
      if (!userPinnedTab) {
        ariaTabs.activate("consultation", { moveFocus: false, userInitiated: false });
      }
    } else if (nextRouteType === "patient_detail") {
      if (!userPinnedTab) {
        ariaTabs.activate("discharge", { moveFocus: false, userInitiated: false });
      }
    } else if (!nextPatientId && !nextConsultationId) {
      userPinnedTab = false;
      ariaTabs.activate("discharge", { moveFocus: false, userInitiated: false });
    }

    syncConsultationUI();
    syncConsultationExtractUI();
  }

  function hide() {
    currentPatientId = null;
    currentConsultationId = null;
    currentRouteType = null;
    routeSessionKey = null;
    userPinnedTab = false;
    currentState = "idle";
    currentData = null;
    patientAddress = null;
    speedDialOpen = false;
    isAutofillBusy = false;
    activeTemplateCase = defaultTemplateCase;
    activeDischargeMode = DISCHARGE_MODES.RA_VIEN;
    coverSheetState = createDefaultCoverSheetState();
    referralState = createDefaultReferralState();
    addressCopyBtn.textContent = "Copy";
    refreshBtn.disabled = false;
    host.hidden = true;
    card.hidden = true;
    clearBody();
    ariaTabs.activate("discharge", { moveFocus: false, userInitiated: false });
    syncOriginChipUI();
    syncSpeedDialUI();
    syncPatientAddressUI();
    syncCoverSheetUI();
    syncReferralUI();
    resetConsultationUIState();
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

    // Discharge auto-fill controls
    const dischargeControls = createEl(doc, "div", "discharge-controls");

    const modeRow = createEl(doc, "div", "discharge-row");
    modeRow.appendChild(createEl(doc, "span", "discharge-label", "Chế độ:"));

    const modeGroup = createEl(doc, "div", "template-toggle discharge-mode-toggle");
    modeGroup.setAttribute?.("role", "group");
    modeGroup.setAttribute?.("aria-label", "Chọn chế độ ra viện hoặc chuyển tuyến");

    raVienModeBtn = createEl(doc, "button", "toggle-btn", "Ra viện");
    raVienModeBtn.type = "button";
    raVienModeBtn.setAttribute?.("data-mode", DISCHARGE_MODES.RA_VIEN);
    raVienModeBtn.addEventListener("click", () => {
      if (isAutofillBusy) {
        return;
      }
      setDischargeMode(DISCHARGE_MODES.RA_VIEN);
      onDischargeModeChange(DISCHARGE_MODES.RA_VIEN);
    });

    chuyenTuyenModeBtn = createEl(doc, "button", "toggle-btn", "Chuyển tuyến");
    chuyenTuyenModeBtn.type = "button";
    chuyenTuyenModeBtn.setAttribute?.("data-mode", DISCHARGE_MODES.CHUYEN_TUYEN);
    chuyenTuyenModeBtn.addEventListener("click", () => {
      if (isAutofillBusy) {
        return;
      }
      setDischargeMode(DISCHARGE_MODES.CHUYEN_TUYEN);
      onDischargeModeChange(DISCHARGE_MODES.CHUYEN_TUYEN);
    });

    modeGroup.appendChild(raVienModeBtn);
    modeGroup.appendChild(chuyenTuyenModeBtn);
    modeRow.appendChild(modeGroup);
    dischargeControls.appendChild(modeRow);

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
        dischargeMode: activeDischargeMode,
      });
    });
    dischargeControls.appendChild(autofillBtn);
    dischargeControls.appendChild(
      createEl(
        doc,
        "div",
        "autofill-hint",
        "Điền 14 trường (gồm giờ ra viện 11:00:00) — không tự bấm Lưu."
      )
    );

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

  function setDischargeMode(nextMode) {
    activeDischargeMode = normalizeDischargeMode(nextMode);
    syncToggleButtons();
    syncReferralUI();
  }

  function getDischargeMode() {
    return activeDischargeMode;
  }

  function setPatientAddress(address) {
    const normalized =
      typeof address === "string" ? address.replace(/[\s\u00a0]+/g, " ").trim() : "";
    patientAddress = normalized || null;
    syncPatientAddressUI();
  }

  function getPatientAddress() {
    return patientAddress;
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

  function setCoverSheetBusy(busy) {
    coverSheetState.busy = Boolean(busy);
    syncCoverSheetUI();
  }

  function setCoverSheetState(nextState = {}) {
    if (!nextState || typeof nextState !== "object") {
      return;
    }
    if ("signed" in nextState) {
      coverSheetState.signed = Boolean(nextState.signed);
    }
    if ("allSigned" in nextState) {
      coverSheetState.allSigned = Boolean(nextState.allSigned);
    }
    if ("partial" in nextState) {
      coverSheetState.partial = Boolean(nextState.partial);
    }
    if ("checked" in nextState) {
      coverSheetState.checked = Boolean(nextState.checked);
    } else if (nextState.signed === true) {
      coverSheetState.checked = true;
    }
    if ("busy" in nextState) {
      coverSheetState.busy = Boolean(nextState.busy);
    }
    if ("signerName" in nextState) {
      coverSheetState.signerName = nextState.signerName ?? null;
    }
    if ("currentSigner" in nextState) {
      coverSheetState.currentSigner = nextState.currentSigner ?? null;
    }
    if ("editorUrl" in nextState) {
      coverSheetState.editorUrl = nextState.editorUrl ?? null;
    }
    if ("coverSheet" in nextState) {
      coverSheetState.coverSheet = nextState.coverSheet ?? null;
    }
    if ("mucB" in nextState) {
      coverSheetState.mucB = nextState.mucB ?? null;
    }
    if ("statusType" in nextState) {
      coverSheetState.statusType = nextState.statusType ?? null;
    }
    if ("statusMessage" in nextState) {
      coverSheetState.statusMessage = nextState.statusMessage ?? null;
    }
    syncCoverSheetUI();
  }

  function setReferralBusy(busy) {
    referralState.busy = Boolean(busy);
    syncReferralUI();
  }

  function setReferralState(nextState = {}) {
    if (!nextState || typeof nextState !== "object") {
      return;
    }
    if ("hasExistingReferral" in nextState) {
      referralState.hasExistingReferral = Boolean(nextState.hasExistingReferral);
    }
    if ("signed" in nextState) {
      referralState.signed = Boolean(nextState.signed);
      if (referralState.signed) {
        referralState.hasExistingReferral = true;
      }
    }
    if ("checked" in nextState) {
      referralState.checked = Boolean(nextState.checked);
    } else if (nextState.signed === true || nextState.hasExistingReferral === true) {
      referralState.checked = true;
    }
    if ("busy" in nextState) {
      referralState.busy = Boolean(nextState.busy);
    }
    if ("soPhieu" in nextState) {
      referralState.soPhieu = nextState.soPhieu ?? null;
    }
    if ("hospitalName" in nextState) {
      referralState.hospitalName = nextState.hospitalName ?? null;
    }
    if ("signerName" in nextState) {
      referralState.signerName = nextState.signerName ?? null;
    }
    if ("statusType" in nextState) {
      referralState.statusType = nextState.statusType ?? null;
    }
    if ("statusMessage" in nextState) {
      referralState.statusMessage = nextState.statusMessage ?? null;
    }
    syncReferralUI();
  }

  function setActiveTab(tabName, { focus = false } = {}) {
    ariaTabs.activate(normalizeWidgetTab(tabName), {
      moveFocus: Boolean(focus),
      userInitiated: false,
    });
  }

  function getActiveTab() {
    return ariaTabs.getActiveTab();
  }

  function setConsultationBusy(busy) {
    isConsultationBusy = Boolean(busy);
    syncConsultationUI();
  }

  function setConsultationAutofillStatus(status) {
    renderStatusInto(consultAutofillStatusSlot, status);
  }

  function setConsultationExtractBusy(busy) {
    consultationExtractState.busy = Boolean(busy);
    syncConsultationExtractUI();
  }

  function setConsultationExtractState(nextState = {}) {
    if (!nextState || typeof nextState !== "object") {
      return;
    }
    if ("checked" in nextState) {
      consultationExtractState.checked = Boolean(nextState.checked);
    }
    if ("loading" in nextState) {
      consultationExtractState.loading = Boolean(nextState.loading);
    }
    if ("busy" in nextState) {
      consultationExtractState.busy = Boolean(nextState.busy);
    }
    if ("hasConsultations" in nextState) {
      consultationExtractState.hasConsultations = Boolean(nextState.hasConsultations);
    }
    if ("hasUnsignedExtract" in nextState) {
      consultationExtractState.hasUnsignedExtract = Boolean(nextState.hasUnsignedExtract);
    }
    if ("allSigned" in nextState) {
      consultationExtractState.allSigned = Boolean(nextState.allSigned);
    }
    if ("targetConsultation" in nextState) {
      consultationExtractState.targetConsultation = nextState.targetConsultation ?? null;
    }
    if ("latestConsultation" in nextState) {
      consultationExtractState.latestConsultation = nextState.latestConsultation ?? null;
    }
    if ("signerName" in nextState) {
      consultationExtractState.signerName = nextState.signerName ?? null;
    }
    if ("error" in nextState) {
      consultationExtractState.error = nextState.error ?? null;
    }
    if ("statusType" in nextState) {
      consultationExtractState.statusType = nextState.statusType ?? null;
    }
    if ("statusMessage" in nextState) {
      consultationExtractState.statusMessage = nextState.statusMessage ?? null;
    }
    syncConsultationExtractUI();
  }

  function destroy() {
    clearFeedbackTimers();
    host.remove?.() ?? host.parentNode?.removeChild?.(host);
  }

  syncOriginChipUI();
  syncSpeedDialUI();
  syncPatientAddressUI();
  syncCoverSheetUI();
  syncReferralUI();
  syncConsultationUI();
  syncConsultationExtractUI();

  return {
    host,
    shadowRoot,
    isSpeedDialOpen: () => speedDialOpen,
    setPatientId,
    setRouteContext,
    setActiveTab,
    getActiveTab,
    hide,
    setLoading,
    setResult,
    setError,
    setPatientAddress,
    getPatientAddress,
    setTemplateCase,
    setDefaultTemplateCase,
    getTemplateCase,
    setDischargeMode,
    getDischargeMode,
    setAutofillBusy,
    setAutofillStatus,
    setCoverSheetBusy,
    setCoverSheetState,
    openCardForCoverSheet,
    setReferralBusy,
    setReferralState,
    openCardForReferral,
    setConsultationBusy,
    setConsultationAutofillStatus,
    setConsultationExtractBusy,
    setConsultationExtractState,
    openCardForConsultation,
    destroy,
  };
}
