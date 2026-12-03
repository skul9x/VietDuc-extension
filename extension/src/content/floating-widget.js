import {
  DISCHARGE_MODES,
  PREOP_CARE_DEFAULT_DATE_OFFSET,
  PREOP_MEAL_DEFAULT_DATE_OFFSET,
  PREOP_STAGES,
  TEMPLATE_CASES,
} from "../shared/constants.js";
import { buildMucAEditorUrl } from "../shared/cover-sheet-domain.js";
import {
  normalizeDischargeMode,
  normalizeTemplateCase,
} from "../shared/discharge-domain.js";
import {
  loadFormLegendOpen,
  saveFormLegendOpen,
  subscribeFormLegendOpen,
} from "../shared/discharge-settings.js";
import {
  buildPreopDateOptions,
  createDefaultPreopSessionState,
  normalizeDateOffset,
  sanitizePreopSessionState,
} from "../shared/preop-domain.js";
import { computeFourFormsDisplay, getFourFormLegendEntries } from "../shared/referral-domain.js";
import {
  computeConsultationExtractDisplay,
  computeCoverSheetDisplay,
  computeMucADisplay,
  computePreopPanelDisplay,
  formatOriginHostLabel,
  normalizeWidgetTab,
  setupAriaTabs,
} from "../shared/ui-helpers.js";

export {
  computeConsultationExtractDisplay,
  computeCoverSheetDisplay,
  computeMucADisplay,
  computePreopPanelDisplay,
  formatOriginHostLabel,
  normalizeWidgetTab,
  setupAriaTabs,
};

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
    --his-font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    --his-bg: #ffffff;
    --his-surface: #f8fafc;
    --his-surface-muted: #f1f5f9;
    --his-border: #e2e8f0;
    --his-border-strong: #cbd5e1;
    --his-text: #0f172a;
    --his-text-secondary: #334155;
    --his-text-muted: #475569;
    --his-text-subtle: #64748b;
    --his-primary: #0284c7;
    --his-primary-hover: #0369a1;
    --his-primary-soft: #e0f2fe;
    --his-success: #059669;
    --his-success-hover: #047857;
    --his-cover: #4f46e5;
    --his-cover-hover: #4338ca;
    --his-referral: #0f766e;
    --his-referral-hover: #115e59;
    --his-referral-soft: #f0fdfa;
    --his-badge-ok-bg: #dcfce7;
    --his-badge-ok-text: #166534;
    --his-badge-warn-bg: #fef3c7;
    --his-badge-warn-text: #92400e;
    --his-badge-error-bg: #fee2e2;
    --his-badge-error-text: #b91c1c;
    --his-badge-muted-bg: #e2e8f0;
    --his-badge-muted-text: #475569;
    --his-status-info-bg: #f0f9ff;
    --his-status-info-text: #0369a1;
    --his-status-info-border: #bae6fd;
    --his-status-success-bg: #f0fdf4;
    --his-status-success-text: #166534;
    --his-status-success-border: #bbf7d0;
    --his-status-warning-bg: #fffbeb;
    --his-status-warning-text: #92400e;
    --his-status-warning-border: #fde68a;
    --his-status-error-bg: #fef2f2;
    --his-status-error-text: #b91c1c;
    --his-status-error-border: #fecaca;
    --his-radius-sm: 6px;
    --his-radius-md: 8px;
    --his-radius-lg: 12px;
    --his-radius-pill: 9999px;
    --his-gap-sm: 6px;
    --his-gap-md: 8px;
    display: block !important;
    position: fixed !important;
    bottom: 24px !important;
    bottom: calc(24px + env(safe-area-inset-bottom, 0px)) !important;
    left: 24px !important;
    z-index: 2147483000 !important;
    font-family: var(--his-font) !important;
    color: var(--his-text) !important;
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
    background: var(--his-bg);
    border: 1px solid var(--his-border-strong);
    border-radius: var(--his-radius-lg);
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18);
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    font-size: 13px;
    line-height: 1.4;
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
    gap: var(--his-gap-md);
    padding: 8px 12px;
    background: var(--his-primary);
    color: #ffffff;
  }

  .card-title-wrap {
    display: flex;
    align-items: center;
    gap: var(--his-gap-sm);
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
    border-radius: var(--his-radius-pill);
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
    border-radius: var(--his-radius-sm);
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

  .auth-error-banner {
    display: flex;
    align-items: center;
    gap: var(--his-gap-sm);
    padding: 6px 12px;
    background: var(--his-status-warning-bg);
    color: var(--his-status-warning-text);
    border-bottom: 1px solid var(--his-status-warning-border);
    font-size: 12px;
    font-weight: 600;
  }

  .auth-error-banner[hidden] {
    display: none;
  }

  .auth-error-icon {
    flex-shrink: 0;
    line-height: 1;
  }

  .auth-error-text {
    min-width: 0;
    word-break: break-word;
  }

  .tab-list {
    display: flex;
    gap: 4px;
    padding: 5px 10px;
    background: var(--his-surface-muted);
    border-bottom: 1px solid var(--his-border-strong);
  }

  .tab-btn {
    appearance: none;
    flex: 1;
    border: 1px solid transparent;
    background: transparent;
    color: var(--his-text-muted);
    border-radius: var(--his-radius-sm);
    padding: 5px 8px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    text-align: center;
    transition: background-color 140ms ease, color 140ms ease;
  }

  .tab-btn:hover {
    background: var(--his-border);
    color: var(--his-text);
  }

  .tab-btn[aria-selected="true"],
  .tab-btn-active {
    background: var(--his-bg);
    color: var(--his-primary-hover);
    border-color: var(--his-border-strong);
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  }

  .tab-btn:focus-visible,
  .icon-btn:focus-visible,
  .address-copy-btn:focus-visible,
  .toggle-btn:focus-visible,
  .autofill-btn:focus-visible,
  .cover-sheet-check-btn:focus-visible,
  .cover-sheet-sign-btn:focus-visible,
  .referral-check-btn:focus-visible,
  .discharge-action-btn:focus-visible,
  .referral-action-btn:focus-visible,
  .muc-a-check-btn:focus-visible,
  .muc-a-open-btn:focus-visible,
  .preop-btn:focus-visible,
  .preop-date-select:focus-visible,
  .consult-autofill-btn:focus-visible,
  .consult-extract-check-btn:focus-visible,
  .consult-extract-sign-btn:focus-visible {
    outline: 2px solid var(--his-primary);
    outline-offset: 1px;
  }

  .tab-panel[hidden] {
    display: none;
  }

  .card-body {
    padding: 8px 12px 10px;
    display: flex;
    flex-direction: column;
    gap: var(--his-gap-sm);
  }

  .status-box {
    padding: 8px 10px;
    border-radius: var(--his-radius-md);
    font-size: 12px;
  }

  .status-loading,
  .status-info {
    background: var(--his-status-info-bg);
    color: var(--his-status-info-text);
    border: 1px solid var(--his-status-info-border);
  }

  .status-success {
    background: var(--his-status-success-bg);
    color: var(--his-status-success-text);
    border: 1px solid var(--his-status-success-border);
  }

  .status-warning {
    background: var(--his-status-warning-bg);
    color: var(--his-status-warning-text);
    border: 1px solid var(--his-status-warning-border);
  }

  .status-error {
    background: var(--his-status-error-bg);
    color: var(--his-status-error-text);
    border: 1px solid var(--his-status-error-border);
  }

  .status-details {
    margin: 4px 0 0;
    padding-left: 16px;
    font-size: 11px;
  }

  .field-muted {
    color: var(--his-text-subtle);
    font-style: italic;
  }

  .patient-address-section {
    padding: 8px 12px;
    border-bottom: 1px solid var(--his-border);
    background: var(--his-surface);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .patient-address-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--his-gap-md);
  }

  .patient-address-label {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--his-text-muted);
  }

  .patient-address-value {
    font-size: 12px;
    color: var(--his-text);
    word-break: break-word;
    white-space: pre-wrap;
    user-select: text;
    -webkit-user-select: text;
    cursor: text;
  }

  .address-copy-btn {
    appearance: none;
    border: 1px solid var(--his-border-strong);
    background: var(--his-bg);
    color: var(--his-text);
    border-radius: var(--his-radius-sm);
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
    user-select: none;
    -webkit-user-select: none;
  }

  .address-copy-btn:hover:not(:disabled) {
    background: var(--his-surface-muted);
  }

  .address-copy-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .discharge-controls {
    display: flex;
    flex-direction: column;
    gap: var(--his-gap-sm);
  }

  .discharge-section-title {
    font-size: 12px;
    font-weight: 700;
    color: #1e293b;
  }

  .discharge-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--his-gap-md);
  }

  .discharge-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--his-text-secondary);
  }

  .template-toggle {
    display: inline-flex;
    border: 1px solid var(--his-border-strong);
    border-radius: var(--his-radius-md);
    overflow: hidden;
    background: var(--his-surface);
  }

  .toggle-btn {
    appearance: none;
    border: none;
    background: transparent;
    color: var(--his-text-muted);
    padding: 4px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .toggle-btn:hover:not(:disabled) {
    background: var(--his-border);
  }

  .toggle-btn[aria-pressed="true"],
  .toggle-btn-active {
    background: var(--his-primary);
    color: #ffffff;
  }

  .toggle-btn[aria-pressed="true"]:hover:not(:disabled),
  .toggle-btn-active:hover:not(:disabled) {
    background: var(--his-primary-hover);
  }

  .toggle-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .autofill-btn {
    appearance: none;
    width: 100%;
    border: none;
    background: var(--his-success);
    color: #ffffff;
    border-radius: var(--his-radius-md);
    padding: 8px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .autofill-btn:hover:not(:disabled) {
    background: var(--his-success-hover);
  }

  .autofill-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .autofill-hint {
    font-size: 11px;
    color: var(--his-text-muted);
  }

  .autofill-status-slot:empty {
    display: none;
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
    border-radius: var(--his-radius-pill);
    background: var(--his-primary);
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
    background: var(--his-primary-hover);
  }

  .fab-launcher-btn[aria-expanded="true"] {
    background: var(--his-text-secondary);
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
    background: var(--his-primary-hover);
    color: #ffffff;
    border-radius: var(--his-radius-pill);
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

  .fab-referral-btn,
  .fab-discharge-btn {
    appearance: none;
    border: none;
    background: var(--his-referral);
    color: #ffffff;
    border-radius: var(--his-radius-pill);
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

  .fab-referral-btn:hover:not(:disabled),
  .fab-discharge-btn:hover:not(:disabled) {
    background: var(--his-referral-hover);
  }

  .fab-referral-btn:disabled,
  .fab-discharge-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .fab-cover-btn {
    appearance: none;
    border: none;
    background: var(--his-cover);
    color: #ffffff;
    border-radius: var(--his-radius-pill);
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
    background: var(--his-cover-hover);
  }

  .fab-cover-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .fab-btn {
    appearance: none;
    border: none;
    background: var(--his-primary);
    color: #ffffff;
    border-radius: var(--his-radius-pill);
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
    background: var(--his-primary-hover);
  }

  .cover-sheet-section {
    padding: 8px 12px 10px;
    border-top: 1px solid var(--his-border);
    display: flex;
    flex-direction: column;
    gap: var(--his-gap-sm);
    background: var(--his-surface);
  }

  .cover-sheet-section[hidden] {
    display: none;
  }

  .cover-sheet-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--his-gap-md);
  }

  .cover-sheet-title {
    font-size: 12px;
    font-weight: 700;
    color: #1e293b;
  }

  .cover-sheet-header-right {
    display: flex;
    align-items: center;
    gap: var(--his-gap-sm);
  }

  .cover-sheet-subbadges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--his-gap-sm);
  }

  .cover-sheet-badge,
  .cover-sheet-p478-badge,
  .cover-sheet-mucb-badge,
  .muc-a-badge,
  .muc-a-subbadge,
  .consult-extract-badge,
  .referral-badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: var(--his-radius-pill);
    font-size: 11px;
    font-weight: 600;
  }

  .referral-subbadges {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--his-gap-sm);
  }

  .referral-p036-badge,
  .referral-p060-badge,
  .referral-p1324-badge,
  .referral-p025-badge,
  .referral-p054-badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: var(--his-radius-pill);
    font-size: 11px;
    font-weight: 600;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: center;
  }

  .referral-p054-badge[hidden],
  .referral-p025-badge[hidden],
  .discharge-action-btn[hidden],
  .referral-action-btn[hidden],
  .fab-discharge-btn[hidden],
  .fab-referral-btn[hidden] {
    display: none;
  }

  .badge-muted {
    background: var(--his-badge-muted-bg);
    color: var(--his-badge-muted-text);
  }

  .badge-ok {
    background: var(--his-badge-ok-bg);
    color: var(--his-badge-ok-text);
  }

  .badge-warn {
    background: var(--his-badge-warn-bg);
    color: var(--his-badge-warn-text);
  }

  .badge-error {
    background: var(--his-badge-error-bg);
    color: var(--his-badge-error-text);
  }

  .cover-sheet-check-btn,
  .muc-a-check-btn,
  .consult-extract-check-btn {
    appearance: none;
    border: 1px solid var(--his-border-strong);
    background: var(--his-bg);
    color: var(--his-text-secondary);
    border-radius: var(--his-radius-sm);
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .cover-sheet-check-btn:hover:not(:disabled),
  .muc-a-check-btn:hover:not(:disabled),
  .consult-extract-check-btn:hover:not(:disabled) {
    background: var(--his-surface-muted);
  }

  .cover-sheet-check-btn:disabled,
  .muc-a-check-btn:disabled,
  .consult-extract-check-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .cover-sheet-signer {
    font-size: 12px;
    color: var(--his-text-secondary);
    word-break: break-word;
  }

  .cover-sheet-actions {
    display: flex;
    gap: var(--his-gap-md);
  }

  .cover-sheet-sign-btn {
    appearance: none;
    flex: 1;
    border: none;
    background: var(--his-cover);
    color: #ffffff;
    border-radius: var(--his-radius-md);
    padding: 8px 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .cover-sheet-sign-btn:hover:not(:disabled) {
    background: var(--his-cover-hover);
  }

  .cover-sheet-sign-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .muc-a-open-btn {
    appearance: none;
    width: 100%;
    border: 1px solid var(--his-border-strong);
    background: var(--his-bg);
    color: var(--his-text);
    border-radius: var(--his-radius-md);
    padding: 8px 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .muc-a-open-btn:hover:not(:disabled) {
    background: var(--his-surface-muted);
  }

  .muc-a-open-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .cover-sheet-status-slot:empty {
    display: none;
  }

  .referral-section {
    padding: 8px 12px 10px;
    border-top: 1px solid var(--his-border);
    display: flex;
    flex-direction: column;
    gap: var(--his-gap-sm);
    background: var(--his-surface);
  }

  .referral-section-emphasized {
    background: var(--his-referral-soft);
    border-top: 2px solid var(--his-referral);
  }

  .referral-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--his-gap-md);
  }

  .referral-title {
    font-size: 12px;
    font-weight: 700;
    color: #1e293b;
  }

  .referral-header-right {
    display: flex;
    align-items: center;
    gap: var(--his-gap-sm);
  }

  .referral-check-btn {
    appearance: none;
    border: 1px solid var(--his-border-strong);
    background: var(--his-bg);
    color: var(--his-text-secondary);
    border-radius: var(--his-radius-sm);
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }

  .referral-check-btn:hover:not(:disabled) {
    background: var(--his-surface-muted);
  }

  .referral-check-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .referral-info {
    font-size: 12px;
    color: var(--his-text-secondary);
    word-break: break-word;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .referral-actions {
    display: flex;
    gap: var(--his-gap-md);
  }

  .referral-action-btn,
  .discharge-action-btn {
    appearance: none;
    flex: 1;
    border: none;
    background: var(--his-referral);
    color: #ffffff;
    border-radius: var(--his-radius-md);
    padding: 8px 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }

  .referral-action-btn:hover:not(:disabled),
  .discharge-action-btn:hover:not(:disabled) {
    background: var(--his-referral-hover);
  }

  .referral-action-btn:disabled,
  .discharge-action-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .referral-status-slot:empty {
    display: none;
  }

  .form-legend {
    padding: 6px 12px 8px;
    border-top: 1px solid var(--his-border);
    background: var(--his-surface);
  }

  .form-legend-summary {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--his-text-muted);
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
    list-style-position: inside;
    border-radius: var(--his-radius-sm);
  }

  .form-legend-summary:focus-visible {
    outline: 2px solid var(--his-primary);
    outline-offset: 2px;
  }

  .form-legend-list {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 8px;
    align-items: baseline;
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--his-border);
  }

  .form-legend-row {
    display: contents;
  }

  .form-legend-code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11px;
    font-weight: 600;
    color: var(--his-text);
    background: var(--his-surface-muted);
    border: 1px solid var(--his-border);
    border-radius: var(--his-radius-sm);
    padding: 1px 5px;
    white-space: nowrap;
  }

  .form-legend-label {
    font-size: 11.5px;
    color: var(--his-text-secondary);
    line-height: 1.35;
  }

  .form-legend-note {
    color: var(--his-text-subtle);
  }

  .consultation-autofill-section,
  .muc-a-section,
  .consultation-extract-section {
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: var(--his-gap-sm);
    background: var(--his-bg);
  }

  .muc-a-section,
  .consultation-extract-section {
    border-top: 1px solid var(--his-border);
    background: var(--his-surface);
  }

  .muc-a-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--his-gap-md);
  }

  .muc-a-header-right {
    display: flex;
    align-items: center;
    gap: var(--his-gap-sm);
  }

  .muc-a-subbadges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--his-gap-sm);
  }

  .consultation-section-title,
  .muc-a-title,
  .consult-extract-title {
    font-size: 12px;
    font-weight: 700;
    color: #1e293b;
  }

  .muc-a-info,
  .consult-extract-info {
    font-size: 12px;
    color: var(--his-text-secondary);
    word-break: break-word;
  }

  .consultation-hint {
    font-size: 12px;
    color: var(--his-text-muted);
  }

  .consult-autofill-btn {
    appearance: none;
    width: 100%;
    border: none;
    background: var(--his-primary);
    color: #ffffff;
    border-radius: var(--his-radius-md);
    padding: 8px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  .consult-autofill-btn:hover:not(:disabled) {
    background: var(--his-primary-hover);
  }

  .consult-autofill-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .consult-extract-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--his-gap-sm);
  }

  .consult-extract-header-right {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--his-gap-sm);
  }

  .consult-extract-sign-btn {
    appearance: none;
    border: none;
    background: var(--his-cover);
    color: #ffffff;
    border-radius: var(--his-radius-sm);
    padding: 3px 8px;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    cursor: pointer;
  }

  .consult-extract-sign-btn:hover:not(:disabled) {
    background: var(--his-cover-hover);
  }

  .consult-extract-sign-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .consult-autofill-status-slot:empty,
  .consult-extract-status-slot:empty,
  .preop-status-slot:empty {
    display: none;
  }

  .status-slot[hidden],
  .preop-status-slot[hidden] {
    display: none;
  }

  .preop-prep-section {
    padding: 10px 12px;
    border-bottom: 1px solid var(--his-border);
    display: flex;
    flex-direction: column;
    gap: var(--his-gap-sm);
    background: var(--his-surface);
    min-width: 0;
  }

  .preop-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--his-gap-sm);
    flex-wrap: wrap;
  }

  .preop-title {
    font-size: 12px;
    font-weight: 700;
    color: #1e293b;
  }

  .preop-stage-badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: var(--his-radius-pill);
    font-size: 11px;
    font-weight: 600;
  }

  .preop-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--his-gap-sm);
    min-width: 0;
  }

  .preop-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--his-text-secondary);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .preop-date-select {
    flex: 1;
    min-width: 0;
    border: 1px solid var(--his-border-strong);
    border-radius: var(--his-radius-sm);
    padding: 4px 6px;
    font-size: 12px;
    color: var(--his-text);
    background: var(--his-bg);
  }

  .preop-date-select:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .preop-care-action-row {
    display: flex;
    align-items: center;
    gap: var(--his-gap-sm);
  }

  .preop-case-toggle {
    flex-shrink: 0;
  }

  .preop-case-toggle .toggle-btn {
    padding: 4px 9px;
    font-size: 11.5px;
    white-space: nowrap;
  }

  .preop-pair-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--his-gap-sm);
  }

  .preop-btn {
    appearance: none;
    border-radius: var(--his-radius-md);
    padding: 6px 8px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    min-width: 0;
  }

  .preop-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .preop-care-btn {
    flex: 1;
    border: none;
    background: var(--his-primary);
    color: #ffffff;
  }

  .preop-care-btn:hover:not(:disabled) {
    background: var(--his-primary-hover);
  }

  .preop-enema-btn,
  .preop-medicine-btn,
  .preop-meal-btn {
    border: 1px solid var(--his-border-strong);
    background: var(--his-bg);
    color: var(--his-text);
  }

  .preop-enema-btn:hover:not(:disabled),
  .preop-medicine-btn:hover:not(:disabled),
  .preop-meal-btn:hover:not(:disabled) {
    background: var(--his-surface-muted);
  }

  .preop-meal-row .preop-meal-btn {
    flex: 0 0 auto;
    min-width: 82px;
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

const PATIENT_ADDRESS_HEADER_SELECTORS = [
  ".patient-header-banner",
  ".ant-descriptions",
  ".ant-page-header",
  "header",
  "[class*='thong-tin']",
];

function isInsideExtensionAddressHost(node) {
  let cursor = node;
  while (cursor) {
    if (cursor.id === WIDGET_ROOT_ID || cursor.id === CONFLICT_ROOT_ID) {
      return true;
    }
    cursor = cursor.parentElement ?? cursor.parentNode ?? null;
  }
  return false;
}

function extractAddressFromNode(node) {
  if (!node) {
    return null;
  }

  const chunks = [];
  collectVisibleAddressText(node, chunks);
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
 * Extracts patient address (`- Địa chỉ: ...` / `Địa chỉ: ...`) from visible HIS page DOM
 * without issuing any background API calls or reading extension shadow hosts.
 * Prioritizes probable patient header/banner containers before falling back to `doc.body`.
 *
 * @param {Document} [doc]
 * @returns {string | null}
 */
export function extractPatientAddressFromDocument(doc = globalThis.document) {
  const root = doc?.body ?? doc?.documentElement;
  if (!root) {
    return null;
  }

  if (typeof root.querySelectorAll === "function") {
    const scanned = new Set();
    for (const selector of PATIENT_ADDRESS_HEADER_SELECTORS) {
      let matches = [];
      try {
        matches = Array.from(root.querySelectorAll(selector));
      } catch {
        matches = [];
      }
      for (const container of matches) {
        if (
          !container ||
          scanned.has(container) ||
          isHiddenAddressNode(container) ||
          isInsideExtensionAddressHost(container)
        ) {
          continue;
        }
        scanned.add(container);
        const candidate = extractAddressFromNode(container);
        if (candidate) {
          return candidate;
        }
      }
    }
  }

  return extractAddressFromNode(root);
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
  onFetch = () => { },
  onCopy = () => false,
  onAutofill = () => { },
  onTemplateChange = () => { },
  onDischargeModeChange = () => { },
  onSignCoverSheet = () => { },
  onCheckCoverSheetStatus = () => { },
  onOpenCoverSheet = () => { },
  onOpenMucA = null,
  onCheckMucAStatus = () => { },
  onSignDischargeFourForms = null,
  onSignReferralFourForms = null,
  onCreateAndSignReferral = () => { },
  onCheckReferralStatus = () => { },
  onOpenWidget = () => { },
  onTabChange = () => { },
  onCheckConsultationStatus = () => { },
  onRunConsultationAutofill = () => { },
  onSignConsultationExtract = () => { },
  onPreopTemplateChange = () => { },
  onCheckPreopState = () => { },
  onRunPreopCare = () => { },
  onRunPreopEnema = () => { },
  onRunPreopMedicine = () => { },
  onRunPreopMeal = () => { },
  storage = globalThis.chrome?.storage?.local,
  storageOnChanged = globalThis.chrome?.storage?.onChanged,
  runtime = globalThis.chrome?.runtime,
  nowDate = new Date(),
} = {}) {
  const triggerSignReferralFourForms =
    typeof onSignReferralFourForms === "function"
      ? onSignReferralFourForms
      : onCreateAndSignReferral;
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

  const dischargeControls = createEl(doc, "div", "discharge-controls");
  dischargeControls.appendChild(
    createEl(doc, "div", "discharge-section-title", "Điền thông tin ra viện")
  );

  const modeRow = createEl(doc, "div", "discharge-row");
  modeRow.appendChild(createEl(doc, "span", "discharge-label", "Chế độ:"));

  const modeGroup = createEl(doc, "div", "template-toggle discharge-mode-toggle");
  modeGroup.setAttribute?.("role", "group");
  modeGroup.setAttribute?.("aria-label", "Chọn chế độ ra viện hoặc chuyển tuyến");

  const raVienModeBtn = createEl(doc, "button", "toggle-btn", "Ra viện");
  raVienModeBtn.type = "button";
  raVienModeBtn.setAttribute?.("data-mode", DISCHARGE_MODES.RA_VIEN);

  const chuyenTuyenModeBtn = createEl(doc, "button", "toggle-btn", "Chuyển tuyến");
  chuyenTuyenModeBtn.type = "button";
  chuyenTuyenModeBtn.setAttribute?.("data-mode", DISCHARGE_MODES.CHUYEN_TUYEN);

  modeGroup.appendChild(raVienModeBtn);
  modeGroup.appendChild(chuyenTuyenModeBtn);
  modeRow.appendChild(modeGroup);
  dischargeControls.appendChild(modeRow);

  const templateRow = createEl(doc, "div", "discharge-row");
  templateRow.appendChild(createEl(doc, "span", "discharge-label", "Mẫu diễn biến:"));

  const toggleGroup = createEl(doc, "div", "template-toggle");
  toggleGroup.setAttribute?.("role", "group");
  toggleGroup.setAttribute?.("aria-label", "Chọn mẫu diễn biến lâm sàng");

  const lungToggleBtn = createEl(doc, "button", "toggle-btn", "Lưng");
  lungToggleBtn.type = "button";
  lungToggleBtn.setAttribute?.("data-case", TEMPLATE_CASES.LUNG);

  const coToggleBtn = createEl(doc, "button", "toggle-btn", "Cổ");
  coToggleBtn.type = "button";
  coToggleBtn.setAttribute?.("data-case", TEMPLATE_CASES.CO);

  toggleGroup.appendChild(lungToggleBtn);
  toggleGroup.appendChild(coToggleBtn);
  templateRow.appendChild(toggleGroup);
  dischargeControls.appendChild(templateRow);

  const autofillBtn = createEl(doc, "button", "autofill-btn", "Điền thông tin ra viện");
  autofillBtn.type = "button";
  autofillBtn.disabled = true;
  dischargeControls.appendChild(autofillBtn);
  dischargeControls.appendChild(
    createEl(
      doc,
      "div",
      "autofill-hint",
      "Điền 14 trường (gồm giờ ra viện 11:00:00) — không tự bấm Lưu."
    )
  );

  const autofillStatusSlot = createEl(doc, "div", "autofill-status-slot");
  autofillStatusSlot.setAttribute?.("aria-live", "polite");
  dischargeControls.appendChild(autofillStatusSlot);
  cardBody.appendChild(dischargeControls);

  const coverSheetSection = createEl(doc, "div", "cover-sheet-section");
  const coverSheetHeader = createEl(doc, "div", "cover-sheet-header");
  const coverSheetTitle = createEl(
    doc,
    "span",
    "cover-sheet-title",
    "Bìa BA & Mục B [HC]"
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
  coverSheetActions.appendChild(coverSheetSignBtn);

  const coverSheetStatusSlot = createEl(doc, "div", "cover-sheet-status-slot");
  coverSheetStatusSlot.setAttribute?.("aria-live", "polite");

  coverSheetSection.appendChild(coverSheetHeader);
  coverSheetSection.appendChild(coverSheetSubBadges);
  coverSheetSection.appendChild(coverSheetSigner);
  coverSheetSection.appendChild(coverSheetActions);
  coverSheetSection.appendChild(coverSheetStatusSlot);

  const referralSection = createEl(doc, "div", "referral-section");
  const referralHeader = createEl(doc, "div", "referral-header");
  const referralTitle = createEl(doc, "span", "referral-title", "4 tờ Ra viện");
  const referralHeaderRight = createEl(doc, "div", "referral-header-right");
  const referralBadge = createEl(doc, "span", "referral-badge badge-muted", "Chưa kiểm tra");
  const referralCheckBtn = createEl(doc, "button", "referral-check-btn", "Kiểm tra");
  referralCheckBtn.type = "button";
  referralHeaderRight.appendChild(referralBadge);
  referralHeaderRight.appendChild(referralCheckBtn);
  referralHeader.appendChild(referralTitle);
  referralHeader.appendChild(referralHeaderRight);

  const referralSubBadges = createEl(doc, "div", "referral-subbadges");
  const referralP036Badge = createEl(
    doc,
    "span",
    "referral-p036-badge badge-muted",
    "P036: Chưa kiểm tra"
  );
  const referralP060Badge = createEl(
    doc,
    "span",
    "referral-p060-badge badge-muted",
    "P060: Chưa kiểm tra"
  );
  const referralP1324Badge = createEl(
    doc,
    "span",
    "referral-p1324-badge badge-muted",
    "P1324: Chưa kiểm tra"
  );
  const referralP025Badge = createEl(
    doc,
    "span",
    "referral-p025-badge badge-muted",
    "P025: Chưa kiểm tra"
  );
  const referralP054Badge = createEl(
    doc,
    "span",
    "referral-p054-badge badge-muted",
    "P054: Chưa kiểm tra"
  );
  referralP054Badge.hidden = true;
  referralSubBadges.appendChild(referralP036Badge);
  referralSubBadges.appendChild(referralP060Badge);
  referralSubBadges.appendChild(referralP1324Badge);
  referralSubBadges.appendChild(referralP025Badge);
  referralSubBadges.appendChild(referralP054Badge);

  const referralInfo = createEl(
    doc,
    "div",
    "referral-info",
    "Chưa có thông tin 4 tờ ra viện"
  );

  const referralActions = createEl(doc, "div", "referral-actions");
  const dischargeActionBtn = createEl(
    doc,
    "button",
    "discharge-action-btn",
    "Gán kí 4 tờ ra viện"
  );
  dischargeActionBtn.type = "button";
  const referralActionBtn = createEl(
    doc,
    "button",
    "referral-action-btn",
    "Gán kí 4 tờ chuyển tuyến"
  );
  referralActionBtn.type = "button";
  referralActionBtn.hidden = true;
  referralActions.appendChild(dischargeActionBtn);
  referralActions.appendChild(referralActionBtn);

  const referralStatusSlot = createEl(doc, "div", "referral-status-slot");
  referralStatusSlot.setAttribute?.("aria-live", "polite");

  referralSection.appendChild(referralHeader);
  referralSection.appendChild(referralSubBadges);
  referralSection.appendChild(referralInfo);
  referralSection.appendChild(referralActions);
  referralSection.appendChild(referralStatusSlot);

  const formLegend = createEl(doc, "details", "form-legend");
  const formLegendSummary = createEl(
    doc,
    "summary",
    "form-legend-summary",
    "Chú thích mã phiếu (P036, P060, P1324, P025, P054)"
  );
  const formLegendList = createEl(doc, "div", "form-legend-list");
  for (const entry of getFourFormLegendEntries()) {
    const row = createEl(doc, "div", "form-legend-row");
    row.appendChild(createEl(doc, "code", "form-legend-code", entry.code));
    const labelEl = createEl(doc, "span", "form-legend-label", entry.label);
    if (entry.note) {
      labelEl.appendChild(createEl(doc, "span", "form-legend-note", ` (${entry.note})`));
    }
    row.appendChild(labelEl);
    formLegendList.appendChild(row);
  }
  formLegend.appendChild(formLegendSummary);
  formLegend.appendChild(formLegendList);

  const authErrorBanner = createEl(doc, "div", "auth-error-banner");
  authErrorBanner.setAttribute?.("role", "alert");
  authErrorBanner.hidden = true;
  const authErrorIcon = createEl(doc, "span", "auth-error-icon", "⚠️");
  authErrorIcon.setAttribute?.("aria-hidden", "true");
  const authErrorText = createEl(doc, "span", "auth-error-text");
  authErrorBanner.appendChild(authErrorIcon);
  authErrorBanner.appendChild(authErrorText);

  panelDischarge.appendChild(cardBody);
  panelDischarge.appendChild(coverSheetSection);
  panelDischarge.appendChild(referralSection);
  panelDischarge.appendChild(formLegend);

  // Tab Panel 2: Làm Hội chẩn
  const panelConsultation = createEl(doc, "section", "tab-panel");
  panelConsultation.id = "panel-consultation";
  panelConsultation.setAttribute?.("role", "tabpanel");
  panelConsultation.setAttribute?.("aria-labelledby", "tab-consultation");
  panelConsultation.hidden = true;

  const preopPrepSection = createEl(doc, "div", "preop-prep-section");
  const preopHeader = createEl(doc, "div", "preop-header");
  preopHeader.appendChild(createEl(doc, "span", "preop-title", "Chuẩn bị mổ cột sống"));
  const preopStageBadge = createEl(doc, "span", "preop-stage-badge badge-muted", "Chưa chọn BN");
  preopHeader.appendChild(preopStageBadge);

  const preopCareDateRow = createEl(doc, "div", "preop-row");
  const preopCareDateLabel = createEl(doc, "label", "preop-label", "Ngày y lệnh:");
  preopCareDateLabel.setAttribute?.("for", "preop-care-date-select");
  preopCareDateLabel.htmlFor = "preop-care-date-select";
  const preopCareDateSelect = createEl(doc, "select", "preop-date-select preop-care-date-select");
  preopCareDateSelect.id = "preop-care-date-select";
  preopCareDateRow.appendChild(preopCareDateLabel);
  preopCareDateRow.appendChild(preopCareDateSelect);

  const preopCareActionRow = createEl(doc, "div", "preop-row preop-care-action-row");
  const preopCaseToggle = createEl(doc, "div", "template-toggle preop-case-toggle");
  preopCaseToggle.setAttribute?.("role", "group");
  preopCaseToggle.setAttribute?.("aria-label", "Chọn mẫu Chăm sóc cấp 2");

  const preopCaseLungBtn = createEl(
    doc,
    "button",
    "toggle-btn toggle-btn-active preop-case-lung-btn",
    "Mổ lưng"
  );
  preopCaseLungBtn.type = "button";
  preopCaseLungBtn.setAttribute?.("aria-pressed", "true");
  preopCaseLungBtn.setAttribute?.("data-preop-case", TEMPLATE_CASES.LUNG);

  const preopCaseCoBtn = createEl(doc, "button", "toggle-btn preop-case-co-btn", "Mổ cổ");
  preopCaseCoBtn.type = "button";
  preopCaseCoBtn.setAttribute?.("aria-pressed", "false");
  preopCaseCoBtn.setAttribute?.("data-preop-case", TEMPLATE_CASES.CO);

  preopCaseToggle.appendChild(preopCaseLungBtn);
  preopCaseToggle.appendChild(preopCaseCoBtn);

  const preopCareBtn = createEl(doc, "button", "preop-btn preop-care-btn", "Chăm sóc cấp 2");
  preopCareBtn.type = "button";
  preopCareBtn.disabled = true;

  preopCareActionRow.appendChild(preopCaseToggle);
  preopCareActionRow.appendChild(preopCareBtn);

  const preopPairActions = createEl(doc, "div", "preop-pair-actions");
  const preopEnemaBtn = createEl(doc, "button", "preop-btn preop-enema-btn", "Thụt tháo");
  preopEnemaBtn.type = "button";
  preopEnemaBtn.disabled = true;
  const preopMedicineBtn = createEl(doc, "button", "preop-btn preop-medicine-btn", "Thuốc cbm cs");
  preopMedicineBtn.type = "button";
  preopMedicineBtn.disabled = true;
  preopPairActions.appendChild(preopEnemaBtn);
  preopPairActions.appendChild(preopMedicineBtn);

  const preopMealRow = createEl(doc, "div", "preop-row preop-meal-row");
  const preopMealDateLabel = createEl(doc, "label", "preop-label", "Ngày ăn:");
  preopMealDateLabel.setAttribute?.("for", "preop-meal-date-select");
  preopMealDateLabel.htmlFor = "preop-meal-date-select";
  const preopMealDateSelect = createEl(doc, "select", "preop-date-select preop-meal-date-select");
  preopMealDateSelect.id = "preop-meal-date-select";
  const preopMealBtn = createEl(doc, "button", "preop-btn preop-meal-btn", "Suất ăn");
  preopMealBtn.type = "button";
  preopMealBtn.disabled = true;
  preopMealRow.appendChild(preopMealDateLabel);
  preopMealRow.appendChild(preopMealDateSelect);
  preopMealRow.appendChild(preopMealBtn);

  const preopStatusSlot = createEl(doc, "div", "preop-status-slot");
  preopStatusSlot.setAttribute?.("role", "status");
  preopStatusSlot.setAttribute?.("aria-live", "polite");
  preopStatusSlot.hidden = true;

  preopPrepSection.appendChild(preopHeader);
  preopPrepSection.appendChild(preopCareDateRow);
  preopPrepSection.appendChild(preopCareActionRow);
  preopPrepSection.appendChild(preopPairActions);
  preopPrepSection.appendChild(preopMealRow);
  preopPrepSection.appendChild(preopStatusSlot);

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

  const mucASection = createEl(doc, "div", "muc-a-section");
  const mucAHeader = createEl(doc, "div", "muc-a-header");
  mucAHeader.appendChild(createEl(doc, "span", "muc-a-title", "Mục A [HC]"));
  const mucAHeaderRight = createEl(doc, "div", "muc-a-header-right");
  const mucABadge = createEl(doc, "span", "muc-a-badge badge-muted", "Chưa kiểm tra");
  const mucACheckBtn = createEl(doc, "button", "muc-a-check-btn", "Kiểm tra");
  mucACheckBtn.type = "button";
  mucACheckBtn.disabled = true;
  mucAHeaderRight.appendChild(mucABadge);
  mucAHeaderRight.appendChild(mucACheckBtn);
  mucAHeader.appendChild(mucAHeaderRight);

  const mucASubBadges = createEl(doc, "div", "muc-a-subbadges");
  const mucASubBadge = createEl(
    doc,
    "span",
    "muc-a-subbadge badge-muted",
    "Mục A [HC]: Chưa kiểm tra"
  );
  mucASubBadges.appendChild(mucASubBadge);

  const mucAInfo = createEl(doc, "div", "muc-a-info", "Chưa kiểm tra Mục A [HC] (P123)");
  const mucAOpenBtn = createEl(doc, "button", "muc-a-open-btn", "Mở Mục A [HC]");
  mucAOpenBtn.type = "button";
  mucAOpenBtn.disabled = true;

  mucASection.appendChild(mucAHeader);
  mucASection.appendChild(mucASubBadges);
  mucASection.appendChild(mucAInfo);
  mucASection.appendChild(mucAOpenBtn);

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
  const consultExtractSignBtn = createEl(
    doc,
    "button",
    "consult-extract-sign-btn",
    "Gán ký"
  );
  consultExtractSignBtn.type = "button";
  consultExtractSignBtn.setAttribute?.("aria-label", "Gán ký Trích biên bản hội chẩn (P205)");
  consultExtractSignBtn.title = "Gán ký Trích biên bản hội chẩn (P205)";
  consultExtractSignBtn.disabled = true;

  consultExtractHeaderRight.appendChild(consultExtractBadge);
  consultExtractHeaderRight.appendChild(consultExtractCheckBtn);
  consultExtractHeaderRight.appendChild(consultExtractSignBtn);
  consultExtractHeader.appendChild(consultExtractHeaderRight);

  const consultExtractInfo = createEl(
    doc,
    "div",
    "consult-extract-info",
    "Chưa kiểm tra Biên bản hội chẩn (P205)"
  );

  const consultExtractStatusSlot = createEl(doc, "div", "consult-extract-status-slot");
  consultExtractStatusSlot.setAttribute?.("aria-live", "polite");

  consultExtractSection.appendChild(consultExtractHeader);
  consultExtractSection.appendChild(consultExtractInfo);
  consultExtractSection.appendChild(consultExtractStatusSlot);

  panelConsultation.appendChild(preopPrepSection);
  panelConsultation.appendChild(consultAutofillSection);
  panelConsultation.appendChild(mucASection);
  panelConsultation.appendChild(consultExtractSection);

  card.appendChild(header);
  card.appendChild(authErrorBanner);
  card.appendChild(patientAddressSection);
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

  const fabDischargeBtn = createEl(
    doc,
    "button",
    "fab-discharge-btn",
    "Gán kí 4 tờ ra viện"
  );
  fabDischargeBtn.type = "button";
  fabDischargeBtn.setAttribute?.("role", "menuitem");

  const fabReferralBtn = createEl(
    doc,
    "button",
    "fab-referral-btn",
    "Gán kí 4 tờ chuyển tuyến"
  );
  fabReferralBtn.type = "button";
  fabReferralBtn.setAttribute?.("role", "menuitem");
  fabReferralBtn.hidden = true;

  const fabCoverBtn = createEl(doc, "button", "fab-cover-btn", "Gán ký Tờ bìa");
  fabCoverBtn.type = "button";
  fabCoverBtn.setAttribute?.("role", "menuitem");

  const fabBtn = createEl(doc, "button", "fab-btn", "Ra viện / Chuyển tuyến");
  fabBtn.type = "button";
  fabBtn.setAttribute?.("role", "menuitem");

  fabBar.appendChild(fabConsultBtn);
  fabBar.appendChild(fabDischargeBtn);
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
  let defaultDischargeMode = normalizeDischargeMode(initialDischargeMode);
  let activeDischargeMode = defaultDischargeMode;
  let userSelectedDischargeMode = false;
  let isAutofillBusy = false;
  let isConsultationBusy = false;
  const feedbackTimers = new Set();
  const preopDateOptions = buildPreopDateOptions(nowDate);
  let preopState = createDefaultPreopSessionState();
  let preopBusy = false;
  let preopBusyAction = null;
  let defaultPreopTemplateCase = defaultTemplateCase;
  let activePreopTemplateCase = defaultPreopTemplateCase;
  let userSelectedPreopCase = false;
  let preopCareDateOffset = PREOP_CARE_DEFAULT_DATE_OFFSET;
  let preopMealDateOffset = PREOP_MEAL_DEFAULT_DATE_OFFSET;

  function populatePreopDateSelect(selectEl, options, defaultOffset) {
    if (!selectEl) {
      return;
    }
    clearElement(selectEl);
    for (const opt of options) {
      const optionEl = createEl(doc, "option", null, opt.label);
      optionEl.value = String(opt.offset);
      if (opt.offset === defaultOffset) {
        optionEl.selected = true;
      }
      selectEl.appendChild(optionEl);
    }
    selectEl.value = String(defaultOffset);
  }

  populatePreopDateSelect(preopCareDateSelect, preopDateOptions, preopCareDateOffset);
  populatePreopDateSelect(preopMealDateSelect, preopDateOptions, preopMealDateOffset);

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
      mucA: null,
      statusType: null,
      statusMessage: null,
    };
  }

  function createDefaultMucAState() {
    return {
      checked: false,
      loading: false,
      error: null,
      mucA: null,
    };
  }

  function createDefaultReferralState() {
    return {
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
      statusType: null,
      statusMessage: null,
      statusDetails: null,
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
  let mucAState = createDefaultMucAState();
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
    const speedDialButtons = [
      fabConsultBtn,
      fabDischargeBtn,
      fabReferralBtn,
      fabCoverBtn,
      fabBtn,
    ];
    for (const btn of speedDialButtons) {
      btn.setAttribute?.("tabindex", speedDialOpen && !btn.hidden ? "0" : "-1");
    }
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
    const mode = normalizeDischargeMode(activeDischargeMode);
    const isRaVien = mode === DISCHARGE_MODES.RA_VIEN;
    const display = computeFourFormsDisplay({
      ...referralState,
      dischargeMode: mode,
    });

    referralTitle.textContent = display.titleText;
    referralBadge.textContent = display.headerBadgeText;
    referralBadge.className = `referral-badge ${display.headerBadgeTone}`;

    referralP036Badge.textContent = display.subBadges.P036.text;
    referralP036Badge.className = `referral-p036-badge ${display.subBadges.P036.tone}`;
    referralP036Badge.title = display.subBadges.P036.tooltip ?? "";

    referralP060Badge.textContent = display.subBadges.P060.text;
    referralP060Badge.className = `referral-p060-badge ${display.subBadges.P060.tone}`;
    referralP060Badge.title = display.subBadges.P060.tooltip ?? "";

    referralP1324Badge.textContent = display.subBadges.P1324.text;
    referralP1324Badge.className = `referral-p1324-badge ${display.subBadges.P1324.tone}`;
    referralP1324Badge.title = display.subBadges.P1324.tooltip ?? "";

    referralP025Badge.hidden = !isRaVien;
    if (display.subBadges.P025) {
      referralP025Badge.textContent = display.subBadges.P025.text;
      referralP025Badge.className = `referral-p025-badge ${display.subBadges.P025.tone}`;
      referralP025Badge.title = display.subBadges.P025.tooltip ?? "";
    }

    referralP054Badge.hidden = isRaVien;
    if (display.subBadges.P054) {
      referralP054Badge.textContent = display.subBadges.P054.text;
      referralP054Badge.className = `referral-p054-badge ${display.subBadges.P054.tone}`;
      referralP054Badge.title = display.subBadges.P054.tooltip ?? "";
    }

    referralSection.className = isRaVien
      ? "referral-section"
      : "referral-section referral-section-emphasized";

    clearElement(referralInfo);
    if (isRaVien) {
      const p025 = referralState.forms?.P025;
      if (referralState.checked && p025?.exists) {
        const totalCount = Number(p025.totalCount) || 0;
        const signedCount = Number(p025.signedCount) || 0;
        referralInfo.appendChild(
          createEl(
            doc,
            "div",
            null,
            `Đơn thuốc (P025): ${totalCount} đơn (${signedCount}/${totalCount} đã ký)`
          )
        );
        referralInfo.appendChild(
          createEl(
            doc,
            "div",
            null,
            "Người ký: Tài khoản HIS đang đăng nhập (quyền cấp 1)"
          )
        );
      } else if (referralState.checked && !p025?.exists) {
        referralInfo.textContent =
          "Chưa có Đơn thuốc (P025) — kiểm tra lại xem đã kê đơn chưa (vẫn bấm gán ký các tờ khác được)";
      } else {
        referralInfo.textContent = "Chưa có thông tin 4 tờ ra viện";
      }
    } else {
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
      } else if (referralState.checked && !referralState.hasExistingReferral) {
        referralInfo.textContent = "P054 chưa tạo — tự tạo trên HIS trước khi gán ký";
      } else {
        referralInfo.textContent = "Chưa có thông tin 4 tờ chuyển tuyến";
      }
    }

    const hasPatient = Boolean(currentPatientId);
    const signDisabled = !hasPatient || referralState.busy || display.allFourSigned;
    referralCheckBtn.disabled = !hasPatient || referralState.busy;

    fabDischargeBtn.hidden = !isRaVien;
    dischargeActionBtn.hidden = !isRaVien;
    fabDischargeBtn.disabled = signDisabled;
    dischargeActionBtn.disabled = signDisabled;
    fabDischargeBtn.textContent = isRaVien ? display.buttonText : "Gán kí 4 tờ ra viện";
    dischargeActionBtn.textContent = isRaVien ? display.buttonText : "Gán kí 4 tờ ra viện";

    fabReferralBtn.hidden = isRaVien;
    referralActionBtn.hidden = isRaVien;
    fabReferralBtn.disabled = signDisabled;
    referralActionBtn.disabled = signDisabled;
    fabReferralBtn.textContent = !isRaVien ? display.buttonText : "Gán kí 4 tờ chuyển tuyến";
    referralActionBtn.textContent = !isRaVien ? display.buttonText : "Gán kí 4 tờ chuyển tuyến";

    renderStatusInto(
      referralStatusSlot,
      referralState.statusMessage
        ? {
          type: referralState.statusType || "info",
          message: referralState.statusMessage,
          details: referralState.statusDetails,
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

  function syncMucAUI() {
    const display = computeMucADisplay(mucAState);
    mucABadge.textContent = display.badgeText;
    mucABadge.className = `muc-a-badge ${display.badgeTone}`;

    mucASubBadge.textContent = display.subBadge.text;
    mucASubBadge.className = `muc-a-subbadge ${display.subBadge.tone}`;

    mucAInfo.textContent = display.infoText;

    const hasContext = Boolean(currentPatientId || currentConsultationId);
    mucACheckBtn.disabled = !hasContext || Boolean(mucAState.loading);
    mucAOpenBtn.disabled = !currentPatientId;
    mucAOpenBtn.textContent = display.openButtonText;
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

    consultExtractSignBtn.hidden = false;
    consultExtractSignBtn.disabled = !hasContext || !display.canSign || display.busy;
    consultExtractSignBtn.textContent = display.buttonText;
    consultExtractSignBtn.title = display.buttonTitle;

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

  function syncPreopUI() {
    const selectedMealOption = preopDateOptions.find(
      (opt) => opt.offset === preopMealDateOffset
    );
    const display = computePreopPanelDisplay({
      hasPatient: Boolean(currentPatientId),
      stage: preopState.stage,
      busy: preopBusy,
      busyAction: preopBusyAction,
      mealOrderedDates: preopState.mealOrderedDates,
      selectedMealDateKey: selectedMealOption?.dateKey ?? null,
    });

    preopStageBadge.textContent = display.stageBadgeText;
    preopStageBadge.className = `preop-stage-badge ${display.stageBadgeTone}`;

    const effectiveCase =
      preopState.stage !== PREOP_STAGES.IDLE && preopState.templateCase
        ? normalizeTemplateCase(preopState.templateCase)
        : activePreopTemplateCase;
    const isLung = effectiveCase === TEMPLATE_CASES.LUNG;
    preopCaseLungBtn.setAttribute?.("aria-pressed", isLung ? "true" : "false");
    preopCaseCoBtn.setAttribute?.("aria-pressed", isLung ? "false" : "true");
    preopCaseLungBtn.className = isLung
      ? "toggle-btn toggle-btn-active preop-case-lung-btn"
      : "toggle-btn preop-case-lung-btn";
    preopCaseCoBtn.className = isLung
      ? "toggle-btn preop-case-co-btn"
      : "toggle-btn toggle-btn-active preop-case-co-btn";
    preopCaseLungBtn.disabled = display.careToggleDisabled;
    preopCaseCoBtn.disabled = display.careToggleDisabled;

    preopCareDateSelect.disabled = display.careDateDisabled;
    preopCareBtn.disabled = !display.careEnabled;
    preopCareBtn.textContent = display.careButtonText;

    preopEnemaBtn.disabled = !display.enemaEnabled;
    preopEnemaBtn.textContent = display.enemaButtonText;

    preopMedicineBtn.disabled = !display.medicineEnabled;
    preopMedicineBtn.textContent = display.medicineButtonText;

    preopMealDateSelect.disabled = display.mealDateDisabled;
    preopMealBtn.disabled = !display.mealEnabled;
    preopMealBtn.textContent = display.mealButtonText;
  }

  function setPreopStatus(status) {
    clearElement(preopStatusSlot);
    preopStatusSlot.textContent = "";
    if (!status || !status.message) {
      preopStatusSlot.hidden = true;
      return;
    }
    preopStatusSlot.hidden = false;
    renderStatusInto(preopStatusSlot, status);
  }

  function clearFeedbackTimers() {
    for (const timer of feedbackTimers) {
      clearTimeout(timer);
    }
    feedbackTimers.clear();
  }

  function resetDischargeAutofillUI() {
    currentData = null;
    isAutofillBusy = false;
    renderStatusInto(autofillStatusSlot, null);
    syncToggleButtons();
    syncAutofillButtonState();
  }

  function syncToggleButtons() {
    const isLung = activeTemplateCase === TEMPLATE_CASES.LUNG;
    lungToggleBtn.setAttribute?.("aria-pressed", isLung ? "true" : "false");
    coToggleBtn.setAttribute?.("aria-pressed", isLung ? "false" : "true");
    lungToggleBtn.className = isLung ? "toggle-btn toggle-btn-active" : "toggle-btn";
    coToggleBtn.className = isLung ? "toggle-btn" : "toggle-btn toggle-btn-active";
    lungToggleBtn.disabled = isAutofillBusy;
    coToggleBtn.disabled = isAutofillBusy;

    const isRaVien = activeDischargeMode === DISCHARGE_MODES.RA_VIEN;
    raVienModeBtn.setAttribute?.("aria-pressed", isRaVien ? "true" : "false");
    chuyenTuyenModeBtn.setAttribute?.("aria-pressed", isRaVien ? "false" : "true");
    raVienModeBtn.className = isRaVien ? "toggle-btn toggle-btn-active" : "toggle-btn";
    chuyenTuyenModeBtn.className = isRaVien ? "toggle-btn" : "toggle-btn toggle-btn-active";
    raVienModeBtn.disabled = isAutofillBusy;
    chuyenTuyenModeBtn.disabled = isAutofillBusy;
  }

  function syncAutofillButtonState() {
    autofillBtn.disabled = !currentPatientId || isAutofillBusy;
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
    let activeTimer = null;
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
          if (activeTimer) {
            clearTimeout(activeTimer);
            feedbackTimers.delete(activeTimer);
            activeTimer = null;
          }
          button.textContent = "Đã copy!";
          const timer = setTimeout(() => {
            feedbackTimers.delete(timer);
            if (activeTimer === timer) {
              activeTimer = null;
            }
            button.textContent = defaultLabel;
          }, COPY_FEEDBACK_MS);
          activeTimer = timer;
          feedbackTimers.add(timer);
        })
        .catch(() => { });
    });
  }

  function openDischargeCard() {
    if (!currentPatientId) {
      return;
    }
    card.hidden = false;
  }

  function openCardForCoverSheet() {
    ariaTabs.activate("discharge", { moveFocus: false, userInitiated: false });
    openDischargeCard();
  }

  function openCardForReferral() {
    ariaTabs.activate("discharge", { moveFocus: false, userInitiated: false });
    openDischargeCard();
  }

  function openCardForConsultation() {
    if (!currentPatientId && !currentConsultationId) {
      return;
    }
    card.hidden = false;
    ariaTabs.activate("consultation", { moveFocus: false, userInitiated: true });
    onOpenWidget("consultation");
  }

  raVienModeBtn.addEventListener("click", () => {
    if (isAutofillBusy) {
      return;
    }
    setDischargeMode(DISCHARGE_MODES.RA_VIEN, { userInitiated: true });
    onDischargeModeChange(DISCHARGE_MODES.RA_VIEN);
  });

  chuyenTuyenModeBtn.addEventListener("click", () => {
    if (isAutofillBusy) {
      return;
    }
    setDischargeMode(DISCHARGE_MODES.CHUYEN_TUYEN, { userInitiated: true });
    onDischargeModeChange(DISCHARGE_MODES.CHUYEN_TUYEN);
  });

  lungToggleBtn.addEventListener("click", () => {
    if (isAutofillBusy) {
      return;
    }
    setTemplateCase(TEMPLATE_CASES.LUNG);
    onTemplateChange(TEMPLATE_CASES.LUNG);
  });

  coToggleBtn.addEventListener("click", () => {
    if (isAutofillBusy) {
      return;
    }
    setTemplateCase(TEMPLATE_CASES.CO);
    onTemplateChange(TEMPLATE_CASES.CO);
  });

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

  fabBtn.addEventListener("click", () => {
    if (!currentPatientId) {
      return;
    }
    const wasConsultation = ariaTabs.getActiveTab() === "consultation";
    ariaTabs.activate("discharge", { moveFocus: false, userInitiated: true });
    if (!card.hidden && !wasConsultation) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
  });

  fabConsultBtn.addEventListener("click", () => {
    openCardForConsultation();
  });

  attachCopyFeedback(addressCopyBtn, () => patientAddress ?? "");

  function triggerSignFourForms(mode, { openCard = false } = {}) {
    const normalizedMode = normalizeDischargeMode(mode);
    const display = computeFourFormsDisplay({
      ...referralState,
      dischargeMode: normalizedMode,
    });
    if (!currentPatientId || referralState.busy || display.allFourSigned) {
      return;
    }
    if (openCard) {
      userPinnedTab = true;
      openCardForReferral();
    }
    if (
      normalizedMode === DISCHARGE_MODES.RA_VIEN &&
      typeof onSignDischargeFourForms === "function"
    ) {
      onSignDischargeFourForms(currentPatientId);
      return;
    }
    triggerSignReferralFourForms(currentPatientId);
  }

  fabDischargeBtn.addEventListener("click", () => {
    if (fabDischargeBtn.hidden) {
      return;
    }
    triggerSignFourForms(DISCHARGE_MODES.RA_VIEN, { openCard: true });
  });

  dischargeActionBtn.addEventListener("click", () => {
    if (dischargeActionBtn.hidden) {
      return;
    }
    triggerSignFourForms(DISCHARGE_MODES.RA_VIEN);
  });

  fabReferralBtn.addEventListener("click", () => {
    if (fabReferralBtn.hidden) {
      return;
    }
    triggerSignFourForms(DISCHARGE_MODES.CHUYEN_TUYEN, { openCard: true });
  });

  referralActionBtn.addEventListener("click", () => {
    if (referralActionBtn.hidden) {
      return;
    }
    triggerSignFourForms(DISCHARGE_MODES.CHUYEN_TUYEN);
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

  mucACheckBtn.addEventListener("click", () => {
    if (mucAState.loading || (!currentPatientId && !currentConsultationId)) {
      return;
    }
    onCheckMucAStatus(currentPatientId);
  });

  mucAOpenBtn.addEventListener("click", () => {
    if (!currentPatientId) {
      return;
    }
    const url =
      mucAState.mucA?.editorUrl ||
      coverSheetState.mucA?.editorUrl ||
      buildMucAEditorUrl(currentPatientId, null, currentWebOrigin || undefined);
    const openHandler = typeof onOpenMucA === "function" ? onOpenMucA : onOpenCoverSheet;
    openHandler(url);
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
    const display = computeConsultationExtractDisplay(consultationExtractState);
    if (
      !display.canSign ||
      consultationExtractState.busy ||
      (!currentPatientId && !currentConsultationId)
    ) {
      return;
    }
    const targetId =
      consultationExtractState.targetConsultation?.id ?? currentConsultationId ?? null;
    onSignConsultationExtract(targetId);
  });

  function selectPreopTemplateCase(nextCase, { focusBtn = null } = {}) {
    if (preopCaseLungBtn.disabled || preopCaseCoBtn.disabled) {
      return;
    }
    userSelectedPreopCase = true;
    activePreopTemplateCase = normalizeTemplateCase(nextCase);
    syncPreopUI();
    focusBtn?.focus?.();
    onPreopTemplateChange(activePreopTemplateCase);
  }

  preopCaseLungBtn.addEventListener("click", () => {
    selectPreopTemplateCase(TEMPLATE_CASES.LUNG);
  });

  preopCaseCoBtn.addEventListener("click", () => {
    selectPreopTemplateCase(TEMPLATE_CASES.CO);
  });

  function handlePreopSegmentKeydown(currentCase, event) {
    if (!event || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) {
      return;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    if (preopCaseLungBtn.disabled || preopCaseCoBtn.disabled) {
      return;
    }
    const nextCase =
      currentCase === TEMPLATE_CASES.LUNG ? TEMPLATE_CASES.CO : TEMPLATE_CASES.LUNG;
    const targetBtn = nextCase === TEMPLATE_CASES.LUNG ? preopCaseLungBtn : preopCaseCoBtn;
    selectPreopTemplateCase(nextCase, { focusBtn: targetBtn });
  }

  preopCaseLungBtn.addEventListener("keydown", (event) => {
    handlePreopSegmentKeydown(TEMPLATE_CASES.LUNG, event);
  });

  preopCaseCoBtn.addEventListener("keydown", (event) => {
    handlePreopSegmentKeydown(TEMPLATE_CASES.CO, event);
  });

  preopCareDateSelect.addEventListener("change", () => {
    preopCareDateOffset = normalizeDateOffset(
      preopCareDateSelect.value,
      PREOP_CARE_DEFAULT_DATE_OFFSET
    );
  });

  preopMealDateSelect.addEventListener("change", () => {
    preopMealDateOffset = normalizeDateOffset(
      preopMealDateSelect.value,
      PREOP_MEAL_DEFAULT_DATE_OFFSET
    );
    syncPreopUI();
  });

  preopCareBtn.addEventListener("click", () => {
    if (preopCareBtn.disabled || !currentPatientId) {
      return;
    }
    const selectedOpt = preopDateOptions.find((opt) => opt.offset === preopCareDateOffset);
    onRunPreopCare({
      patientId: currentPatientId,
      dateOffset: preopCareDateOffset,
      dateKey: selectedOpt?.dateKey,
      templateCase: activePreopTemplateCase,
    });
  });

  preopEnemaBtn.addEventListener("click", () => {
    if (preopEnemaBtn.disabled || !currentPatientId) {
      return;
    }
    onRunPreopEnema({
      patientId: currentPatientId,
    });
  });

  preopMedicineBtn.addEventListener("click", () => {
    if (preopMedicineBtn.disabled || !currentPatientId) {
      return;
    }
    onRunPreopMedicine({
      patientId: currentPatientId,
    });
  });

  preopMealBtn.addEventListener("click", () => {
    if (preopMealBtn.disabled || !currentPatientId) {
      return;
    }
    const selectedOpt = preopDateOptions.find((opt) => opt.offset === preopMealDateOffset);
    onRunPreopMeal({
      patientId: currentPatientId,
      dateOffset: preopMealDateOffset,
      dateKey: selectedOpt?.dateKey,
    });
  });

  refreshBtn.addEventListener("click", () => {
    if (ariaTabs.getActiveTab() === "consultation") {
      if (currentPatientId || currentConsultationId) {
        if (!preopBusy) {
          onCheckPreopState(currentPatientId);
        }
        if (!mucAState.loading) {
          onCheckMucAStatus(currentPatientId);
        }
        onCheckConsultationStatus(currentPatientId);
      }
      return;
    }
    if (!currentPatientId) {
      return;
    }
    if (!coverSheetState.busy) {
      onCheckCoverSheetStatus(currentPatientId);
    }
    if (!referralState.busy) {
      onCheckReferralStatus(currentPatientId);
    }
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

  function resetPreopUIState() {
    preopState = createDefaultPreopSessionState();
    preopBusy = false;
    preopBusyAction = null;
    userSelectedPreopCase = false;
    activePreopTemplateCase = defaultPreopTemplateCase;
    preopCareDateOffset = PREOP_CARE_DEFAULT_DATE_OFFSET;
    preopMealDateOffset = PREOP_MEAL_DEFAULT_DATE_OFFSET;
    populatePreopDateSelect(
      preopCareDateSelect,
      preopDateOptions,
      PREOP_CARE_DEFAULT_DATE_OFFSET
    );
    populatePreopDateSelect(
      preopMealDateSelect,
      preopDateOptions,
      PREOP_MEAL_DEFAULT_DATE_OFFSET
    );
    setPreopStatus(null);
    syncPreopUI();
  }

  function resetConsultationUIState() {
    isConsultationBusy = false;
    consultationExtractState = createDefaultConsultationExtractState();
    renderStatusInto(consultAutofillStatusSlot, null);
    syncConsultationUI();
    syncConsultationExtractUI();
  }

  function setAuthError(message) {
    const text = typeof message === "string" ? message.trim() : "";
    authErrorText.textContent = text;
    authErrorBanner.hidden = !text;
  }

  function resetPatientScopedState(nextPatientId = null) {
    clearFeedbackTimers();
    setAuthError(null);
    currentPatientId = nextPatientId;
    currentState = "idle";
    currentData = null;
    patientAddress = null;
    speedDialOpen = false;
    isAutofillBusy = false;
    userSelectedDischargeMode = false;
    activeTemplateCase = defaultTemplateCase;
    activeDischargeMode = defaultDischargeMode;
    coverSheetState = createDefaultCoverSheetState();
    mucAState = createDefaultMucAState();
    referralState = createDefaultReferralState();
    addressCopyBtn.textContent = "Copy";
    refreshBtn.disabled = false;
    resetPreopUIState();
  }

  function setPatientId(patientId) {
    const normalized = patientId ? String(patientId) : null;
    if (!normalized) {
      hide();
      return;
    }
    if (normalized !== currentPatientId) {
      resetPatientScopedState(normalized);
      if (!currentConsultationId) {
        card.hidden = true;
        resetDischargeAutofillUI();
        resetConsultationUIState();
      } else {
        resetDischargeAutofillUI();
      }
      if (!currentRouteType && !userPinnedTab) {
        ariaTabs.activate("discharge", { moveFocus: false, userInitiated: false });
      }
      syncSpeedDialUI();
      syncPatientAddressUI();
      syncCoverSheetUI();
      syncMucAUI();
      syncReferralUI();
      syncConsultationUI();
      syncConsultationExtractUI();
      syncPreopUI();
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
      if (!nextPatientId) {
        mucAState = createDefaultMucAState();
      }
      resetConsultationUIState();
    }

    if ("patientId" in routeContext && nextPatientId === null && currentPatientId !== null) {
      resetPatientScopedState(null);
      resetDischargeAutofillUI();
      syncSpeedDialUI();
      syncPatientAddressUI();
      syncCoverSheetUI();
      syncReferralUI();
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
      resetPreopUIState();
    }

    syncMucAUI();
    syncConsultationUI();
    syncConsultationExtractUI();
    syncPreopUI();
  }

  function hide() {
    currentConsultationId = null;
    currentRouteType = null;
    routeSessionKey = null;
    userPinnedTab = false;
    resetPatientScopedState(null);
    host.hidden = true;
    card.hidden = true;
    resetDischargeAutofillUI();
    ariaTabs.activate("discharge", { moveFocus: false, userInitiated: false });
    syncOriginChipUI();
    syncSpeedDialUI();
    syncPatientAddressUI();
    syncCoverSheetUI();
    syncMucAUI();
    syncReferralUI();
    resetConsultationUIState();
    resetPreopUIState();
  }

  function setLoading() {
    currentState = "loading";
    syncAutofillButtonState();
  }

  function setResult(data) {
    currentState = "success";
    currentData = data ?? null;
    isAutofillBusy = false;
    refreshBtn.disabled = false;
    syncToggleButtons();
    syncAutofillButtonState();
  }

  function setError(message, code) {
    currentState = "error";
    currentData = null;
    isAutofillBusy = false;
    refreshBtn.disabled = false;

    let displayMessage = message ? String(message) : "Không thể tải thông tin phẫu thuật.";
    if (
      (code === "NO_TOKEN" || code === "UNAUTHORIZED") &&
      !displayMessage.includes("Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới")
    ) {
      displayMessage = `${displayMessage} Vui lòng F5 tải lại trang HIS để lấy phiên đăng nhập mới.`;
    }
    setAutofillStatus({
      type: "error",
      message: displayMessage,
    });
    syncToggleButtons();
    syncAutofillButtonState();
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

  function setDischargeMode(nextMode, { userInitiated = false } = {}) {
    const normalized = normalizeDischargeMode(nextMode);
    if (userInitiated) {
      userSelectedDischargeMode = true;
    }
    if (normalized !== activeDischargeMode) {
      referralState.statusType = null;
      referralState.statusMessage = null;
      referralState.statusDetails = null;
    }
    activeDischargeMode = normalized;
    syncToggleButtons();
    syncReferralUI();
    syncSpeedDialUI();
  }

  function setDefaultDischargeMode(
    nextDefaultMode,
    { preserveUserSelection = false } = {}
  ) {
    defaultDischargeMode = normalizeDischargeMode(nextDefaultMode);
    if (preserveUserSelection && userSelectedDischargeMode) {
      return;
    }
    if (defaultDischargeMode !== activeDischargeMode) {
      referralState.statusType = null;
      referralState.statusMessage = null;
      referralState.statusDetails = null;
    }
    activeDischargeMode = defaultDischargeMode;
    syncToggleButtons();
    syncReferralUI();
    syncSpeedDialUI();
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
    renderStatusInto(autofillStatusSlot, status);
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
    if ("mucA" in nextState) {
      coverSheetState.mucA = nextState.mucA ?? null;
      mucAState = {
        ...mucAState,
        checked: "checked" in nextState ? Boolean(nextState.checked) : true,
        loading: false,
        error: null,
        mucA: nextState.mucA ?? null,
      };
      syncMucAUI();
    }
    if ("statusType" in nextState) {
      coverSheetState.statusType = nextState.statusType ?? null;
    }
    if ("statusMessage" in nextState) {
      coverSheetState.statusMessage = nextState.statusMessage ?? null;
    }
    syncCoverSheetUI();
  }

  function setMucAState(nextState = {}) {
    if (!nextState || typeof nextState !== "object") {
      return;
    }
    if ("checked" in nextState) {
      mucAState.checked = Boolean(nextState.checked);
    }
    if ("loading" in nextState) {
      mucAState.loading = Boolean(nextState.loading);
    }
    if ("error" in nextState) {
      mucAState.error = nextState.error ?? null;
    }
    if ("mucA" in nextState) {
      mucAState.mucA = nextState.mucA ?? null;
      coverSheetState.mucA = nextState.mucA ?? null;
    }
    syncMucAUI();
  }

  function setReferralBusy(busy) {
    referralState.busy = Boolean(busy);
    syncReferralUI();
  }

  function setReferralState(nextState = {}) {
    if (!nextState || typeof nextState !== "object") {
      return;
    }
    if ("forms" in nextState) {
      referralState.forms = nextState.forms ?? null;
    }
    if ("allFourSigned" in nextState) {
      referralState.allFourSigned = Boolean(nextState.allFourSigned);
    }
    if ("signedFormsCount" in nextState) {
      referralState.signedFormsCount = Number(nextState.signedFormsCount) || 0;
    }
    if ("existingFormsCount" in nextState) {
      referralState.existingFormsCount = Number(nextState.existingFormsCount) || 0;
    }
    if ("failedForm" in nextState) {
      referralState.failedForm = nextState.failedForm ?? null;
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
    } else if (
      nextState.signed === true ||
      nextState.hasExistingReferral === true ||
      nextState.forms != null
    ) {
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
    if ("statusDetails" in nextState) {
      referralState.statusDetails = Array.isArray(nextState.statusDetails)
        ? nextState.statusDetails
        : null;
    } else if ("statusMessage" in nextState && !nextState.statusMessage) {
      referralState.statusDetails = null;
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

  function setPreopState(nextState = {}) {
    const rawState =
      nextState && typeof nextState === "object" && "pipelineState" in nextState
        ? nextState.pipelineState
        : nextState;
    preopState = sanitizePreopSessionState(rawState);
    syncPreopUI();
  }

  function setPreopBusy(busy, action = null) {
    preopBusy = Boolean(busy);
    preopBusyAction = preopBusy ? (typeof action === "string" ? action : null) : null;
    syncPreopUI();
  }

  function setDefaultPreopTemplateCase(
    nextDefaultCase,
    { preserveUserSelection = false } = {}
  ) {
    defaultPreopTemplateCase = normalizeTemplateCase(nextDefaultCase);
    if (!(preserveUserSelection && userSelectedPreopCase)) {
      activePreopTemplateCase = defaultPreopTemplateCase;
    }
    syncPreopUI();
  }

  let lastSyncedLegendOpen = Boolean(formLegend.open);
  const applyFormLegendOpen = (nextOpen) => {
    const normalized = Boolean(nextOpen);
    lastSyncedLegendOpen = normalized;
    if (Boolean(formLegend.open) !== normalized) {
      formLegend.open = normalized;
    }
  };
  formLegend.addEventListener("toggle", () => {
    const nextOpen = Boolean(formLegend.open);
    if (nextOpen === lastSyncedLegendOpen) {
      return;
    }
    lastSyncedLegendOpen = nextOpen;
    void saveFormLegendOpen(nextOpen, { storage, runtime });
  });
  const stopObservingLegend = subscribeFormLegendOpen(
    (nextOpen) => {
      applyFormLegendOpen(nextOpen);
    },
    { storageOnChanged, runtime }
  );
  void loadFormLegendOpen({ storage, runtime }).then((savedOpen) => {
    applyFormLegendOpen(savedOpen);
  });

  function destroy() {
    clearFeedbackTimers();
    stopObservingLegend();
    host.remove?.() ?? host.parentNode?.removeChild?.(host);
  }

  syncOriginChipUI();
  syncSpeedDialUI();
  syncPatientAddressUI();
  syncToggleButtons();
  syncAutofillButtonState();
  syncCoverSheetUI();
  syncMucAUI();
  syncReferralUI();
  syncConsultationUI();
  syncConsultationExtractUI();
  syncPreopUI();

  return {
    host,
    shadowRoot,
    isSpeedDialOpen: () => speedDialOpen,
    setPatientId,
    setRouteContext,
    setAuthError,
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
    setDefaultDischargeMode,
    getDischargeMode,
    setAutofillBusy,
    setAutofillStatus,
    setCoverSheetBusy,
    setCoverSheetState,
    setMucAState,
    openCardForCoverSheet,
    setReferralBusy,
    setReferralState,
    openCardForReferral,
    setConsultationBusy,
    setConsultationAutofillStatus,
    setConsultationExtractBusy,
    setConsultationExtractState,
    openCardForConsultation,
    setPreopState,
    setPreopBusy,
    setPreopStatus,
    setDefaultPreopTemplateCase,
    destroy,
  };
}
