/**
 * Pure UI helper functions shared between the Floating Widget and Toolbar Popup.
 * Kept free of `window`, `document`, and `chrome.*` references for lightweight
 * bundle splitting and Node.js testability.
 */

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
 * @param {object} [state]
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
  if (partial || (checked && hasMucB && p478Signed !== mucBSigned)) {
    badgeText = p478Signed && !mucBSigned ? "Thiếu Mục B (P116)" : "Thiếu P478";
    badgeTone = "badge-warn";
  } else if (allSigned) {
    badgeText = "Đã gán ký";
    badgeTone = "badge-ok";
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
 * Computes decoupled UI descriptors for the Tab 2 `Mục A [HC]` (`P123`) status card.
 *
 * @param {object} [state]
 * @returns {{
 *   exists: boolean,
 *   signed: boolean,
 *   badgeText: string,
 *   badgeTone: string,
 *   subBadge: { text: string, tone: string },
 *   infoText: string,
 *   openButtonText: string
 * }}
 */
export function computeMucADisplay(state = {}) {
  const source = state && typeof state === "object" ? state : {};
  const mucA = source.mucA && typeof source.mucA === "object" ? source.mucA : source;
  const checked = Boolean(source.checked);
  const loading = Boolean(source.loading);
  const rawError = source.error ?? mucA.error ?? null;
  const errorText =
    rawError == null
      ? null
      : typeof rawError === "string"
        ? rawError.trim() || null
        : String(rawError).trim() || null;
  const exists = Boolean(mucA.exists);
  const signed = Boolean(mucA.signed);
  const rawSigner = mucA.signerName ?? source.signerName ?? null;
  const signerName =
    typeof rawSigner === "string" && rawSigner.trim() !== "" ? rawSigner.trim() : null;

  let badgeText;
  let badgeTone;
  let subBadge;
  let infoText;

  if (loading) {
    badgeText = "Đang kiểm tra...";
    badgeTone = "badge-muted";
    subBadge = { text: "Mục A [HC]: Đang kiểm tra...", tone: "badge-muted" };
    infoText = "Đang kiểm tra trạng thái Mục A [HC] (P123)...";
  } else if (!checked) {
    badgeText = "Chưa kiểm tra";
    badgeTone = "badge-muted";
    subBadge = { text: "Mục A [HC]: Chưa kiểm tra", tone: "badge-muted" };
    infoText = "Chưa kiểm tra Mục A [HC] (P123)";
  } else if (errorText && !exists) {
    badgeText = "Lỗi kiểm tra";
    badgeTone = "badge-warn";
    subBadge = { text: "Mục A [HC]: Lỗi kiểm tra", tone: "badge-warn" };
    infoText = errorText;
  } else if (!exists) {
    badgeText = "Không có";
    badgeTone = "badge-muted";
    subBadge = { text: "Mục A [HC]: Không có", tone: "badge-muted" };
    infoText = "Bệnh án không có Mục A Ngoại khoa (P123)";
  } else if (!signed) {
    badgeText = "Thiếu Mục A [HC]";
    badgeTone = "badge-warn";
    subBadge = { text: "Mục A [HC]: Chưa ký", tone: "badge-warn" };
    infoText = "Mục A [HC] (P123) chưa được ký — bấm Mở Mục A [HC] để xử lý";
  } else {
    badgeText = "Đã ký";
    badgeTone = "badge-ok";
    subBadge = { text: "Mục A [HC]: Đã ký", tone: "badge-ok" };
    infoText = signerName
      ? `Mục A [HC] (P123) đã ký — ${signerName}`
      : "Mục A [HC] (P123) đã ký";
  }

  return {
    exists,
    signed,
    badgeText,
    badgeTone,
    subBadge,
    infoText,
    openButtonText: "Mở Mục A [HC]",
  };
}

/**
 * Computes UI descriptors for the always-visible inline `Trích biên bản hội chẩn (P205)` header & action.
 *
 * @param {object} [state]
 */
export function computeConsultationExtractDisplay(state = {}) {
  const busy = Boolean(state.busy);
  const compactBtnText = busy ? "Đang ký..." : "Gán ký";

  if (state.loading) {
    return {
      showSignButton: true,
      canSign: false,
      busy,
      badgeText: "Đang kiểm tra...",
      badgeTone: "badge-muted",
      infoText: "Đang kiểm tra Biên bản hội chẩn...",
      buttonText: "Gán ký",
      buttonTitle: "Đang kiểm tra trạng thái Trích biên bản hội chẩn (P205)...",
    };
  }

  if (state.checked && state.hasConsultations === false) {
    return {
      showSignButton: true,
      canSign: false,
      busy,
      badgeText: "Chưa có BBHC",
      badgeTone: "badge-muted",
      infoText: "Chưa có Biên bản hội chẩn",
      buttonText: "Gán ký",
      buttonTitle: "Bệnh nhân chưa có Biên bản hội chẩn để gán ký (P205)",
    };
  }

  if (state.hasConsultations === true && state.hasUnsignedExtract === true) {
    const targetId = state.targetConsultation?.id;
    return {
      showSignButton: true,
      canSign: !busy,
      busy,
      badgeText: "Chưa gán ký",
      badgeTone: "badge-warn",
      infoText: targetId
        ? `Biên bản #${targetId} chưa gán ký Trích BBHC (P205)`
        : "Có Biên bản chưa gán ký Trích BBHC (P205)",
      buttonText: compactBtnText,
      buttonTitle: "Gán ký Trích biên bản hội chẩn (P205)",
    };
  }

  if (state.hasConsultations === true && state.hasUnsignedExtract === false) {
    const signer = state.latestConsultation?.signerName || state.signerName || null;
    return {
      showSignButton: true,
      canSign: false,
      busy,
      badgeText: "Đã gán ký",
      badgeTone: "badge-ok",
      infoText: signer
        ? `Đã gán ký Trích BBHC (P205) — ${signer}`
        : "Đã gán ký Trích BBHC (P205)",
      buttonText: "Gán ký",
      buttonTitle: "Trích biên bản hội chẩn (P205) đã được gán ký",
    };
  }

  if (state.checked && state.error) {
    return {
      showSignButton: true,
      canSign: !busy,
      busy,
      badgeText: "Lỗi kiểm tra",
      badgeTone: "badge-warn",
      infoText: "Không thể kiểm tra trạng thái Biên bản hội chẩn (P205).",
      buttonText: compactBtnText,
      buttonTitle: "Thử gán ký trực tiếp Trích biên bản hội chẩn (P205)",
    };
  }

  return {
    showSignButton: true,
    canSign: !busy,
    busy,
    badgeText: "Chưa kiểm tra",
    badgeTone: "badge-muted",
    infoText: "Chưa kiểm tra Biên bản hội chẩn (P205)",
    buttonText: compactBtnText,
    buttonTitle: "Gán ký trực tiếp Trích biên bản hội chẩn (P205) không cần kiểm tra trước",
  };
}

const PREOP_STAGE_DESCRIPTORS = Object.freeze({
  IDLE: Object.freeze({
    stageBadgeText: "Bước 1/3: Chờ CS cấp 2",
    stageBadgeTone: "badge-muted",
  }),
  CARE_CREATED: Object.freeze({
    stageBadgeText: "Bước 2/3: Chờ Thụt tháo",
    stageBadgeTone: "badge-warn",
  }),
  ENEMA_ORDERED: Object.freeze({
    stageBadgeText: "Bước 3/3: Chờ Thuốc & ký",
    stageBadgeTone: "badge-warn",
  }),
  COMPLETED: Object.freeze({
    stageBadgeText: "Đã xong 3 bước CBM",
    stageBadgeTone: "badge-ok",
  }),
});

/**
 * Computes pure stepper button locks, badge text/tone, and busy labels for the
 * v5.6 Tab 2 Pre-Operative Preparation panel.
 *
 * @param {object} [state]
 */
export function computePreopPanelDisplay(state = {}) {
  const source = state && typeof state === "object" ? state : {};
  const hasPatient = Boolean(source.hasPatient);
  const rawStage = typeof source.stage === "string" ? source.stage : "IDLE";
  const stage = Object.hasOwn(PREOP_STAGE_DESCRIPTORS, rawStage) ? rawStage : "IDLE";
  const busy = Boolean(source.busy);
  const busyAction = typeof source.busyAction === "string" ? source.busyAction : null;
  const mealOrderedDates = Array.isArray(source.mealOrderedDates) ? source.mealOrderedDates : [];
  const selectedMealDateKey =
    typeof source.selectedMealDateKey === "string" ? source.selectedMealDateKey : null;
  const mealAlreadyOrderedForSelectedDate = Boolean(
    source.mealAlreadyOrderedForSelectedDate ||
      (selectedMealDateKey && mealOrderedDates.includes(selectedMealDateKey))
  );

  const careButtonText =
    busyAction === "care" ? "Đang tạo CS cấp 2..." : "Chăm sóc cấp 2";
  const enemaButtonText =
    busyAction === "enema" ? "Đang đặt Thụt tháo..." : "Thụt tháo";
  const medicineButtonText =
    busyAction === "medicine" ? "Đang kê Thuốc & ký..." : "Thuốc cbm cs";
  const cementButtonText =
    busyAction === "cement" ? "Đang chạy CBM Bơm xi măng..." : "CBM Bơm xi măng";
  const mealButtonText =
    busyAction === "meal"
      ? "Đang đặt Suất ăn..."
      : mealAlreadyOrderedForSelectedDate
        ? "Đã đặt Suất ăn"
        : "Suất ăn";

  if (!hasPatient) {
    return {
      hasPatient: false,
      stage,
      busy,
      busyAction,
      stageBadgeText: "Chưa chọn BN",
      stageBadgeTone: "badge-muted",
      careToggleDisabled: true,
      careDateDisabled: true,
      careEnabled: false,
      enemaEnabled: false,
      medicineEnabled: false,
      cementEnabled: false,
      mealEnabled: false,
      mealDateDisabled: true,
      careButtonText,
      enemaButtonText,
      medicineButtonText,
      cementButtonText,
      mealButtonText,
    };
  }

  const descriptor = PREOP_STAGE_DESCRIPTORS[stage];
  const isIdle = stage === "IDLE";
  const canRunCement = stage === "IDLE" || stage === "CARE_CREATED";

  return {
    hasPatient: true,
    stage,
    busy,
    busyAction,
    stageBadgeText: descriptor.stageBadgeText,
    stageBadgeTone: descriptor.stageBadgeTone,
    careToggleDisabled: !isIdle || busy,
    careDateDisabled: !isIdle || busy,
    careEnabled: isIdle && !busy,
    enemaEnabled: stage === "CARE_CREATED" && !busy,
    medicineEnabled: stage === "ENEMA_ORDERED" && !busy,
    cementEnabled: canRunCement && !busy,
    mealEnabled: !busy && !mealAlreadyOrderedForSelectedDate,
    mealDateDisabled: busy,
    careButtonText,
    enemaButtonText,
    medicineButtonText,
    cementButtonText,
    mealButtonText,
  };
}

const PREOP_FALLBACK_ERROR_MESSAGES = Object.freeze({
  care: "Không thể tạo Chăm sóc cấp 2.",
  enema: "Không thể đặt Thụt tháo.",
  medicine: "Không thể kê thuốc CBM CS.",
  cement: "Không thể thực hiện CBM Bơm xi măng.",
  meal: "Không thể đặt Suất ăn.",
});

function buildPreopWarningFallbackHeadline(actionKey, response) {
  if (actionKey === "care") {
    const idSuffix = response?.data?.toDieuTriId ? ` (Tờ #${response.data.toDieuTriId})` : "";
    return `Đã tạo Chăm sóc cấp 2${idSuffix} — tiếp theo: Thụt tháo (lưu ý):`;
  }
  if (actionKey === "enema") {
    return "Đã chỉ định Thụt tháo — tiếp theo: Thuốc cbm cs (lưu ý):";
  }
  if (actionKey === "meal") {
    const dateSuffix = response?.data?.dateKey ? ` (${response.data.dateKey})` : "";
    return `Đã đặt Suất ăn${dateSuffix} & ký P088 thành công (lưu ý):`;
  }
  if (actionKey === "medicine") {
    return "Đã kê thuốc còn tồn kho & ký P088 (có thuốc hết tồn kho):";
  }
  if (actionKey === "cement") {
    const idSuffix = response?.data?.toDieuTriId ? ` (Tờ #${response.data.toDieuTriId})` : "";
    return `Đã hoàn tất CBM Bơm xi măng${idSuffix} & ký P088 (đã bỏ qua Thụt tháo & Agatop/Stiprol — lưu ý):`;
  }
  return "Thao tác chuẩn bị mổ hoàn tất (có lưu ý):";
}

/**
 * Formats the UI outcome (`type`, `message`, `details`) for a pre-op action response
 * across both the Toolbar Popup and Floating Widget.
 *
 * @param {string} actionKey
 * @param {Record<string, unknown> | null | undefined} response
 * @param {(message: string, code?: unknown) => string} [appendReconnectGuidance]
 * @returns {{ type: "success" | "warning" | "error", message: string, details: string[] }}
 */
export function formatPreopActionOutcome(
  actionKey,
  response,
  appendReconnectGuidance = (msg) => msg
) {
  const formatGuidance =
    typeof appendReconnectGuidance === "function"
      ? appendReconnectGuidance
      : (msg) => msg;

  const explicitMessage =
    typeof response?.message === "string" && response.message.trim() !== ""
      ? response.message.trim()
      : null;

  if (!response?.ok) {
    const fallbackError =
      typeof actionKey === "string" && Object.hasOwn(PREOP_FALLBACK_ERROR_MESSAGES, actionKey)
        ? PREOP_FALLBACK_ERROR_MESSAGES[actionKey]
        : null;
    const rawMessage =
      explicitMessage || fallbackError || "Thao tác chuẩn bị mổ thất bại.";
    return {
      type: "error",
      message: formatGuidance(rawMessage, response?.code),
      details: [],
    };
  }

  const warnings = Array.isArray(response.warnings)
    ? response.warnings
        .filter((item) => typeof item === "string" && item.trim() !== "")
        .map((item) => item.trim())
    : [];

  if (response.code === "DUPLICATE_ENEMA" || response.warning === true) {
    return {
      type: "warning",
      message:
        explicitMessage ||
        "Đã có Thụt tháo trên tờ điều trị này — chuyển sang bước Thuốc cbm cs.",
      details: warnings,
    };
  }

  if (warnings.length > 0) {
    return {
      type: "warning",
      message: explicitMessage || buildPreopWarningFallbackHeadline(actionKey, response),
      details: warnings,
    };
  }

  if (actionKey === "care") {
    const idSuffix = response.data?.toDieuTriId ? ` (Tờ #${response.data.toDieuTriId})` : "";
    return {
      type: "success",
      message:
        explicitMessage || `Đã tạo Chăm sóc cấp 2${idSuffix} — tiếp theo: Thụt tháo.`,
      details: [],
    };
  }
  if (actionKey === "enema") {
    return {
      type: "success",
      message:
        explicitMessage || "Đã chỉ định Thụt tháo — tiếp theo: Thuốc cbm cs.",
      details: [],
    };
  }
  if (actionKey === "medicine") {
    return {
      type: "success",
      message:
        explicitMessage || "Đã kê bộ thuốc CBM CS & ký Tờ điều trị (P088) thành công.",
      details: [],
    };
  }
  if (actionKey === "cement") {
    const idSuffix = response.data?.toDieuTriId ? ` (Tờ #${response.data.toDieuTriId})` : "";
    return {
      type: "success",
      message:
        explicitMessage ||
        `Đã hoàn tất CBM Bơm xi măng${idSuffix} & ký Tờ điều trị (P088) thành công (đã bỏ qua Thụt tháo & Agatop/Stiprol).`,
      details: [],
    };
  }

  const dateSuffix = response.data?.dateKey ? ` (${response.data.dateKey})` : "";
  return {
    type: "success",
    message: explicitMessage || `Đã đặt Suất ăn${dateSuffix} & ký P088 thành công.`,
    details: [],
  };
}
