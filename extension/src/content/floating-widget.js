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
    width: 376px;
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

  .fab-bar[data-open="true"] > button:nth-child(3) {
    animation-delay: 0ms;
  }

  .fab-bar[data-open="true"] > button:nth-child(2) {
    animation-delay: 30ms;
  }

  .fab-bar[data-open="true"] > button:nth-child(1) {
    animation-delay: 60ms;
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

  .card button:focus-visible {
    outline: 3px solid #2563eb;
    outline-offset: 2px;
  }

  .card-header button:focus-visible {
    outline-color: #ffffff;
  }

  @media (prefers-reduced-motion: reduce) {
    .fab-launcher-btn,
    .fab-bar[data-open="true"] > button {
      animation: none !important;
      transition: none !important;
    }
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

  .cover-sheet-badge {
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

  .cover-sheet-check-btn {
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

  .cover-sheet-check-btn:hover:not(:disabled) {
    background: #f1f5f9;
  }

  .cover-sheet-check-btn:disabled {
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

  .patient-identity {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 2px 8px;
    padding: 8px 12px;
    border-bottom: 1px solid #e2e8f0;
    background: #f0f9ff;
    color: #0f172a;
  }

  .patient-identity-name {
    font-size: 14px;
    font-weight: 700;
    word-break: break-word;
  }

  .patient-identity-name.field-muted {
    font-size: 12px;
    font-weight: 500;
    font-style: italic;
    color: #475569;
  }

  .patient-identity-id {
    font-size: 12px;
    color: #334155;
    font-variant-numeric: tabular-nums;
  }

  .sign-confirm {
    margin: 10px 12px 0;
    padding: 10px 12px;
    border: 2px solid #d97706;
    border-radius: 10px;
    background: #fffbeb;
    color: #78350f;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .sign-confirm[hidden] {
    display: none;
  }

  .sign-confirm-title {
    margin: 0;
    font-size: 13px;
    font-weight: 700;
  }

  .sign-confirm-details {
    margin: 0;
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 8px;
    font-size: 12px;
  }

  .sign-confirm-details dt {
    color: #92400e;
  }

  .sign-confirm-details dd {
    margin: 0;
    font-weight: 600;
    color: #0f172a;
    word-break: break-word;
  }

  .sign-confirm-actions {
    display: flex;
    gap: 8px;
  }

  .sign-confirm-yes,
  .sign-confirm-no {
    appearance: none;
    flex: 1;
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .sign-confirm-yes {
    border: none;
    background: #b45309;
    color: #ffffff;
  }

  .sign-confirm-yes:hover {
    background: #92400e;
  }

  .sign-confirm-no {
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #0f172a;
  }

  .sign-confirm-no:hover {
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

/**
 * Creates the Shadow DOM floating button and result card widget.
 *
 * @param {{
 *   doc?: Document,
 *   initialTemplateCase?: "lung" | "co",
 *   initialDischargeMode?: "ra_vien" | "chuyen_tuyen",
 *   onFetch?: (patientId: string) => void,
 *   onCopy?: (text: string) => Promise<boolean> | boolean,
 *   onAutofill?: (info: { patientId: string | null, surgeryData: object | null, templateCase: "lung" | "co", dischargeMode: "ra_vien" | "chuyen_tuyen" }) => void,
 *   onTemplateChange?: (templateCase: "lung" | "co") => void,
 *   onDischargeModeChange?: (dischargeMode: "ra_vien" | "chuyen_tuyen") => void,
 *   onSignCoverSheet?: (patientId: string) => void,
 *   onCheckCoverSheetStatus?: (patientId: string) => void,
 *   onOpenCoverSheet?: (url: string) => void,
 *   onCreateAndSignReferral?: (patientId: string) => void,
 *   onCheckReferralStatus?: (patientId: string) => void
 * }} [options]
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

  const patientIdentity = createEl(doc, "div", "patient-identity");
  const patientIdentityName = createEl(doc, "span", "patient-identity-name field-muted");
  const patientIdentityId = createEl(doc, "span", "patient-identity-id");
  patientIdentity.appendChild(patientIdentityName);
  patientIdentity.appendChild(patientIdentityId);

  const signConfirm = createEl(doc, "div", "sign-confirm");
  signConfirm.hidden = true;
  signConfirm.setAttribute?.("role", "alertdialog");
  signConfirm.setAttribute?.("aria-label", "Xác nhận ký phiếu");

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
  const coverSheetTitle = createEl(doc, "span", "cover-sheet-title", "Tờ bìa bệnh án (P478)");
  const coverSheetHeaderRight = createEl(doc, "div", "cover-sheet-header-right");
  const coverSheetBadge = createEl(doc, "span", "cover-sheet-badge badge-muted", "Chưa kiểm tra");
  const coverSheetCheckBtn = createEl(doc, "button", "cover-sheet-check-btn", "Kiểm tra");
  coverSheetCheckBtn.type = "button";
  coverSheetHeaderRight.appendChild(coverSheetBadge);
  coverSheetHeaderRight.appendChild(coverSheetCheckBtn);
  coverSheetHeader.appendChild(coverSheetTitle);
  coverSheetHeader.appendChild(coverSheetHeaderRight);

  const coverSheetSigner = createEl(
    doc,
    "div",
    "cover-sheet-signer",
    "Người ký: Tài khoản HIS đang đăng nhập"
  );

  const coverSheetActions = createEl(doc, "div", "cover-sheet-actions");
  const coverSheetSignBtn = createEl(doc, "button", "cover-sheet-sign-btn", "Gán ký Tờ bìa BA");
  coverSheetSignBtn.type = "button";
  const coverSheetOpenBtn = createEl(doc, "button", "cover-sheet-open-btn", "Mở Tờ bìa BA");
  coverSheetOpenBtn.type = "button";
  coverSheetActions.appendChild(coverSheetSignBtn);
  coverSheetActions.appendChild(coverSheetOpenBtn);

  const coverSheetStatusSlot = createEl(doc, "div", "cover-sheet-status-slot");
  coverSheetStatusSlot.setAttribute?.("aria-live", "polite");

  coverSheetSection.appendChild(coverSheetHeader);
  coverSheetSection.appendChild(coverSheetSigner);
  coverSheetSection.appendChild(coverSheetActions);
  coverSheetSection.appendChild(coverSheetStatusSlot);

  const referralSection = createEl(doc, "div", "referral-section");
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

  card.appendChild(header);
  card.appendChild(patientIdentity);
  card.appendChild(signConfirm);
  card.appendChild(patientAddressSection);
  card.appendChild(cardBody);
  card.appendChild(coverSheetSection);
  card.appendChild(referralSection);

  const fabBar = createEl(doc, "div", "fab-bar");
  fabBar.id = "his-fab-speed-dial-menu";
  fabBar.setAttribute?.("role", "menu");
  fabBar.setAttribute?.("aria-label", "Công cụ nhanh HIS");

  const fabReferralBtn = createEl(doc, "button", "fab-referral-btn", "Tạo & Ký Chuyển tuyến");
  fabReferralBtn.type = "button";
  fabReferralBtn.setAttribute?.("role", "menuitem");

  const fabCoverBtn = createEl(doc, "button", "fab-cover-btn", "Gán ký Tờ bìa");
  fabCoverBtn.type = "button";
  fabCoverBtn.setAttribute?.("role", "menuitem");

  const fabBtn = createEl(doc, "button", "fab-btn", "PT mới nhất");
  fabBtn.type = "button";
  fabBtn.setAttribute?.("role", "menuitem");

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
  let currentState = "idle"; // "idle" | "loading" | "success" | "error"
  let currentData = null;
  let patientAddress = null;
  let patientName = null;
  let pendingSign = null; // null | "cover" | "referral"
  let pendingSignReturnFocus = null;
  let speedDialOpen = false;
  let defaultTemplateCase = normalizeTemplateCase(initialTemplateCase);
  let activeTemplateCase = defaultTemplateCase;
  let activeDischargeMode = normalizeDischargeMode(initialDischargeMode);
  let isAutofillBusy = false;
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
      signerName: null,
      currentSigner: null,
      editorUrl: null,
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

  let coverSheetState = createDefaultCoverSheetState();
  let referralState = createDefaultReferralState();

  function syncSpeedDialUI() {
    fabBar.hidden = !speedDialOpen;
    fabBar.setAttribute?.("data-open", speedDialOpen ? "true" : "false");
    fabLauncherBtn.setAttribute?.("aria-expanded", speedDialOpen ? "true" : "false");
    const label = speedDialOpen ? "Thu gọn công cụ HIS" : "Mở công cụ HIS";
    fabLauncherBtn.setAttribute?.("aria-label", label);
    fabLauncherBtn.title = label;
    fabLauncherBtn.textContent = speedDialOpen ? "✕" : "☰";
    const itemTabIndex = speedDialOpen ? "0" : "-1";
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

  function syncPatientIdentityUI() {
    patientIdentityName.textContent = patientName
      ? `BN: ${patientName}`
      : "BN: chưa tải tên (xem trên trang HIS)";
    patientIdentityName.className = patientName
      ? "patient-identity-name"
      : "patient-identity-name field-muted";
    patientIdentityId.textContent = currentPatientId ? `Mã đợt ĐT: ${currentPatientId}` : "";
  }

  function getCoverSheetSignerLabel() {
    return coverSheetState.currentSigner?.displayLabel || "Tài khoản HIS đang đăng nhập";
  }

  function getReferralSignerLabel() {
    return referralState.signerName || "Theo cài đặt (KCV 2202)";
  }

  function isSignAvailable(kind) {
    if (!currentPatientId) {
      return false;
    }
    const state = kind === "cover" ? coverSheetState : referralState;
    return !state.busy && !state.signed;
  }

  function renderSignConfirm() {
    clearElement(signConfirm);
    if (!pendingSign) {
      signConfirm.hidden = true;
      return;
    }
    const isCover = pendingSign === "cover";
    signConfirm.appendChild(
      createEl(
        doc,
        "p",
        "sign-confirm-title",
        isCover ? "Xác nhận gán ký Tờ bìa bệnh án?" : "Xác nhận tạo & ký Giấy chuyển tuyến?"
      )
    );

    const details = createEl(doc, "dl", "sign-confirm-details");
    const rows = [
      ["Bệnh nhân", patientName || "Chưa tải tên — kiểm tra trên trang HIS"],
      ["Mã đợt ĐT", currentPatientId || "—"],
      ["Phiếu", isCover ? "Tờ bìa bệnh án (P478)" : "Giấy chuyển tuyến (P054)"],
      ["Người ký", isCover ? getCoverSheetSignerLabel() : getReferralSignerLabel()],
    ];
    for (const [label, value] of rows) {
      details.appendChild(createEl(doc, "dt", null, label));
      details.appendChild(createEl(doc, "dd", null, String(value)));
    }
    signConfirm.appendChild(details);

    const actions = createEl(doc, "div", "sign-confirm-actions");
    const yesBtn = createEl(
      doc,
      "button",
      "sign-confirm-yes",
      isCover ? "Xác nhận ký" : "Xác nhận tạo & ký"
    );
    yesBtn.type = "button";
    const noBtn = createEl(doc, "button", "sign-confirm-no", "Hủy");
    noBtn.type = "button";
    yesBtn.addEventListener("click", confirmPendingSign);
    noBtn.addEventListener("click", () => cancelPendingSign());
    actions.appendChild(yesBtn);
    actions.appendChild(noBtn);
    signConfirm.appendChild(actions);
    signConfirm.hidden = false;

    // Safest default for keyboard users: an accidental Enter cancels instead of signing.
    noBtn.focus?.();
  }

  function requestSign(kind, returnFocusEl) {
    if (!isSignAvailable(kind)) {
      return;
    }
    if (card.hidden || currentState === "idle") {
      openCardWithIdleHint();
    }
    pendingSign = kind;
    pendingSignReturnFocus = returnFocusEl ?? null;
    renderSignConfirm();
  }

  function cancelPendingSign({ restoreFocus = true } = {}) {
    if (!pendingSign) {
      return;
    }
    const returnTo = pendingSignReturnFocus;
    pendingSign = null;
    pendingSignReturnFocus = null;
    renderSignConfirm();
    if (restoreFocus && returnTo && !returnTo.disabled) {
      returnTo.focus?.();
    }
  }

  function confirmPendingSign() {
    const kind = pendingSign;
    cancelPendingSign({ restoreFocus: false });
    if (!kind || !isSignAvailable(kind)) {
      return;
    }
    if (kind === "cover") {
      onSignCoverSheet(currentPatientId);
    } else {
      onCreateAndSignReferral(currentPatientId);
    }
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
    if (coverSheetState.signed) {
      coverSheetBadge.textContent = "Đã gán ký";
      coverSheetBadge.className = "cover-sheet-badge badge-ok";
    } else if (coverSheetState.checked) {
      coverSheetBadge.textContent = "Chưa gán ký";
      coverSheetBadge.className = "cover-sheet-badge badge-warn";
    } else {
      coverSheetBadge.textContent = "Chưa kiểm tra";
      coverSheetBadge.className = "cover-sheet-badge badge-muted";
    }

    const displaySigner =
      coverSheetState.signed && coverSheetState.signerName
        ? coverSheetState.signerName
        : coverSheetState.currentSigner?.displayLabel || "Tài khoản HIS đang đăng nhập";
    coverSheetSigner.textContent = `Người ký: ${displaySigner}`;

    const hasPatient = Boolean(currentPatientId);
    const signDisabled = !hasPatient || coverSheetState.busy || coverSheetState.signed;
    fabCoverBtn.disabled = signDisabled;
    coverSheetSignBtn.disabled = signDisabled;
    coverSheetCheckBtn.disabled = !hasPatient || coverSheetState.busy;
    coverSheetOpenBtn.disabled = !hasPatient;

    if (coverSheetState.busy) {
      fabCoverBtn.textContent = "Đang gán ký...";
      coverSheetSignBtn.textContent = "Đang gán ký...";
    } else if (coverSheetState.signed) {
      fabCoverBtn.textContent = "Đã gán ký";
      coverSheetSignBtn.textContent = "Đã gán ký";
    } else {
      fabCoverBtn.textContent = "Gán ký Tờ bìa";
      coverSheetSignBtn.textContent = "Gán ký Tờ bìa BA";
    }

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
    openCardWithIdleHint();
  }

  function openCardForReferral() {
    openCardWithIdleHint();
  }

  attachCopyFeedback(addressCopyBtn, () => patientAddress ?? "");

  fabReferralBtn.addEventListener("click", () => {
    requestSign("referral", fabReferralBtn);
  });

  referralActionBtn.addEventListener("click", () => {
    requestSign("referral", referralActionBtn);
  });

  referralCheckBtn.addEventListener("click", () => {
    if (!currentPatientId || referralState.busy) {
      return;
    }
    onCheckReferralStatus(currentPatientId);
  });

  fabCoverBtn.addEventListener("click", () => {
    requestSign("cover", fabCoverBtn);
  });

  coverSheetSignBtn.addEventListener("click", () => {
    requestSign("cover", coverSheetSignBtn);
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
    const url = coverSheetState.editorUrl || buildCoverSheetEditorUrl(currentPatientId);
    onOpenCoverSheet(url);
  });

  refreshBtn.addEventListener("click", () => {
    triggerFetch();
  });

  const speedDialItems = [fabReferralBtn, fabCoverBtn, fabBtn];

  function getEnabledSpeedDialItems() {
    return speedDialItems.filter((item) => !item.disabled);
  }

  function openSpeedDial(focusPosition) {
    speedDialOpen = true;
    syncSpeedDialUI();
    if (!focusPosition) {
      return;
    }
    const items = getEnabledSpeedDialItems();
    if (items.length > 0) {
      (focusPosition === "last" ? items[items.length - 1] : items[0]).focus?.();
    }
  }

  fabLauncherBtn.addEventListener("click", () => {
    if (speedDialOpen) {
      speedDialOpen = false;
      syncSpeedDialUI();
      return;
    }
    openSpeedDial(null);
  });

  // WAI-ARIA menu button: ArrowUp/ArrowDown on the launcher opens the menu and moves focus in.
  fabLauncherBtn.addEventListener("keydown", (event) => {
    const key = event?.key;
    if (key !== "ArrowUp" && key !== "ArrowDown") {
      return;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    openSpeedDial(key === "ArrowUp" ? "last" : "first");
  });

  // Roving focus inside the open menu: arrows wrap around, Home/End jump to the ends.
  fabBar.addEventListener("keydown", (event) => {
    const key = event?.key;
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(key)) {
      return;
    }
    const items = getEnabledSpeedDialItems();
    if (items.length === 0) {
      return;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    if (key === "Home") {
      items[0].focus?.();
      return;
    }
    if (key === "End") {
      items[items.length - 1].focus?.();
      return;
    }
    const currentIndex = items.indexOf(event.target);
    const step = key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      currentIndex < 0
        ? step > 0
          ? 0
          : items.length - 1
        : (currentIndex + step + items.length) % items.length;
    items[nextIndex].focus?.();
  });

  shell.addEventListener("keydown", (event) => {
    if (event?.key !== "Escape") {
      return;
    }
    if (!speedDialOpen && card.hidden) {
      return;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    if (pendingSign) {
      cancelPendingSign();
      return;
    }
    if (speedDialOpen) {
      speedDialOpen = false;
      syncSpeedDialUI();
      fabLauncherBtn.focus?.();
      return;
    }
    card.hidden = true;
  });

  closeBtn.addEventListener("click", () => {
    cancelPendingSign({ restoreFocus: false });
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
      patientAddress = null;
      patientName = null;
      pendingSign = null;
      pendingSignReturnFocus = null;
      speedDialOpen = false;
      isAutofillBusy = false;
      activeTemplateCase = defaultTemplateCase;
      activeDischargeMode = DISCHARGE_MODES.RA_VIEN;
      coverSheetState = createDefaultCoverSheetState();
      referralState = createDefaultReferralState();
      addressCopyBtn.textContent = "Copy";
      refreshBtn.disabled = false;
      card.hidden = true;
      clearBody();
      syncSpeedDialUI();
      renderSignConfirm();
      syncPatientAddressUI();
      syncCoverSheetUI();
      syncReferralUI();
    }
    syncPatientIdentityUI();
    host.hidden = false;
  }

  function hide() {
    currentPatientId = null;
    currentState = "idle";
    currentData = null;
    patientAddress = null;
    patientName = null;
    pendingSign = null;
    pendingSignReturnFocus = null;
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
    syncSpeedDialUI();
    syncPatientIdentityUI();
    renderSignConfirm();
    syncPatientAddressUI();
    syncCoverSheetUI();
    syncReferralUI();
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

  function setPatientName(name) {
    const normalized = typeof name === "string" ? name.replace(/[\s\u00a0]+/g, " ").trim() : "";
    patientName = normalized || null;
    syncPatientIdentityUI();
    if (pendingSign) {
      renderSignConfirm();
    }
  }

  function getPatientName() {
    return patientName;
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

  function destroy() {
    clearFeedbackTimers();
    host.remove?.() ?? host.parentNode?.removeChild?.(host);
  }

  syncSpeedDialUI();
  syncPatientIdentityUI();
  syncPatientAddressUI();
  syncCoverSheetUI();
  syncReferralUI();

  return {
    host,
    shadowRoot,
    isSpeedDialOpen: () => speedDialOpen,
    setPatientId,
    hide,
    setLoading,
    setResult,
    setError,
    setPatientAddress,
    getPatientAddress,
    setPatientName,
    getPatientName,
    getPendingSign: () => pendingSign,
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
    destroy,
  };
}
