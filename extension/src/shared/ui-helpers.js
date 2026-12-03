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
 * Computes UI descriptors for the conditional `Trích biên bản hội chẩn (P205)` card.
 *
 * @param {object} [state]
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
