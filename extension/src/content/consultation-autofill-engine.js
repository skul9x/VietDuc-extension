import {
  buildConsultationAutofillPayload,
  buildConsultationPreOpSummaryText,
  CONSULTATION_FIELD_SPECS,
  formatDemographicPhrase,
} from "../shared/consultation-autofill-domain.js";
import {
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_WAIT_TIMEOUT_MS,
  EXTENSION_ROOT_IDS,
  buildLabelIndex,
  defaultSleep,
  getMultiTagItems,
  hasClass,
  isFastElementHidden,
  matchSelectOption,
  normalizeConsultationLabel,
  normalizeDomText,
  queryAllSafe,
  stripVietnameseDiacritics,
  writeMultiSelectField,
  writeSingleSelectField,
  writeTextControl,
} from "./antd-dom-helpers.js";
import {
  findConsultationContainer,
  hasAnyConsultationMarker,
  inspectConsultationFormOccupancy,
  locateConsultationFieldControl,
  locateConsultationFieldControlFromIndex,
  readConsultationControlValue,
} from "./consultation-modal-locator.js";
import { CONFLICT_CHOICES } from "./discharge-conflict-modal.js";

export const CONSULTATION_AUTOFILL_MODES = Object.freeze({
  ONLY_EMPTY: "only_empty",
  OVERWRITE_ALL: "overwrite_all",
});

export const DEFAULT_SWAP_POLL_INTERVAL_MS = 150;
const DEFAULT_SWAP_TIMEOUT_MS = 4000;
const SKIP_DEMO_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "TEXTAREA",
  "INPUT",
  "SELECT",
  "SVG",
]);
const BLOCK_DEMO_TAGS = new Set([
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

const SURGICAL_SWAP_MARKER_KEYS = new Set([
  "truocPt",
  "loaiPt",
  "phuongPhapPt",
  "yKienThongQuaMo",
  "ptvChinh",
]);

const SURGICAL_SWAP_MARKER_LABELS = Object.freeze(
  CONSULTATION_FIELD_SPECS.filter(
    (spec) => spec.phase === "body" && SURGICAL_SWAP_MARKER_KEYS.has(spec.key)
  )
    .flatMap((spec) => spec.labelAliases ?? (spec.label ? [spec.label] : []))
    .map((label) => normalizeConsultationLabel(label))
    .filter(Boolean)
);

function normalizeConflictMode(rawMode) {
  if (rawMode === "only_empty" || rawMode === "fill_empty_only") {
    return CONSULTATION_AUTOFILL_MODES.ONLY_EMPTY;
  }
  return CONSULTATION_AUTOFILL_MODES.OVERWRITE_ALL;
}

const DEMOGRAPHICS_HEADER_SELECTOR =
  'header, .ant-page-header, [class*="header"], [class*="banner"], [class*="patient"]';

function isNodeOrAncestorHiddenOrExtension(el, stopAt) {
  let cur = el;
  while (cur) {
    if (cur.id && EXTENSION_ROOT_IDS.has(cur.id)) {
      return true;
    }
    if (isFastElementHidden(cur)) {
      return true;
    }
    if (cur === stopAt) {
      break;
    }
    cur = cur.parentElement ?? cur.parentNode ?? null;
  }
  return false;
}

function collectVisibleBannerSegments(root) {
  if (!root) {
    return [];
  }

  const segments = [];
  let currentLine = "";

  const flushLine = () => {
    const cleaned = normalizeDomText(currentLine);
    if (cleaned) {
      segments.push(cleaned);
    }
    currentLine = "";
  };

  const visit = (node) => {
    if (!node) {
      return;
    }
    if (node.nodeType === 3) {
      const text = typeof node.nodeValue === "string" ? node.nodeValue : node.textContent ?? "";
      if (text) {
        currentLine += text;
      }
      return;
    }

    if (EXTENSION_ROOT_IDS.has(node.id)) {
      return;
    }

    const tagName = String(node.tagName || "").toUpperCase();
    if (SKIP_DEMO_TAGS.has(tagName)) {
      return;
    }
    if (node !== root && isFastElementHidden(node)) {
      return;
    }

    const isBlock = BLOCK_DEMO_TAGS.has(tagName);
    if (isBlock) {
      flushLine();
    }

    const children = node.childNodes;
    if (children && typeof children.length === "number" && children.length > 0) {
      for (let idx = 0; idx < children.length; idx += 1) {
        visit(children[idx]);
      }
    } else if (typeof node.textContent === "string" && node.textContent) {
      currentLine += node.textContent;
    }

    if (isBlock) {
      flushLine();
    }
  };

  visit(root);
  flushLine();
  return segments;
}

function extractDemographicsFromSegments(segments) {
  let genderText = null;
  let ageYears = null;

  const genderRegex = /(?:^|[^\p{L}\p{N}_])(Nam|Nữ)(?=$|[^\p{L}\p{N}_])/u;
  const ageRegex = /(?:^|[^\p{L}\p{N}_])(\d{1,3})\s*tuổi(?=$|[^\p{L}\p{N}_])/iu;

  // Prefer banner segments containing both gender and age on the same line (e.g. "Nam - 74 tuổi").
  for (const segment of segments) {
    const gMatch = segment.match(genderRegex);
    const aMatch = segment.match(ageRegex);
    if (gMatch && aMatch) {
      const parsedAge = Number(aMatch[1]);
      if (Number.isInteger(parsedAge) && parsedAge >= 0 && parsedAge <= 130) {
        genderText = gMatch[1] === "Nữ" ? "Nữ" : "Nam";
        ageYears = parsedAge;
        return {
          genderText,
          ageYears,
        };
      }
    }
  }

  for (const segment of segments) {
    if (ageYears === null) {
      const aMatch = segment.match(ageRegex);
      if (aMatch) {
        const parsedAge = Number(aMatch[1]);
        if (Number.isInteger(parsedAge) && parsedAge >= 0 && parsedAge <= 130) {
          ageYears = parsedAge;
        }
      }
    }
    if (!genderText) {
      const gMatch = segment.match(genderRegex);
      if (gMatch) {
        genderText = gMatch[1] === "Nữ" ? "Nữ" : "Nam";
      }
    }
    if (genderText && ageYears !== null) {
      break;
    }
  }

  return {
    genderText,
    ageYears,
  };
}

/**
 * Fallback extractor for patient biological gender (`"Nam"` / `"Nữ"`) and age in years
 * from visible HIS patient header/banner DOM text (handling adjacent inline spans such as
 * `"PHẠM VĂN CHÚC (Nam - 74 tuổi - 08/06/1952)"`).
 *
 * Uses header-first scoping + `isFastElementHidden` (zero `getComputedStyle()` calls),
 * falling back to `document.body` only when header/banner nodes yield incomplete demographics.
 *
 * @param {Document} [doc]
 * @param {Window} [_win]
 * @returns {{ genderText: "Nam" | "Nữ" | null, ageYears: number | null, phrase: string }}
 */
export function readConsultationDemographicsFromDom(
  doc = globalThis.document,
  _win = globalThis.window
) {
  if (!doc) {
    return {
      genderText: null,
      ageYears: null,
      phrase: formatDemographicPhrase(null, null),
    };
  }

  const bodyRoot = doc.body ?? doc.documentElement;
  let genderText = null;
  let ageYears = null;

  const rawCandidates = queryAllSafe(doc, DEMOGRAPHICS_HEADER_SELECTOR);
  const candidateSet = new Set();
  for (const el of rawCandidates) {
    if (
      !el ||
      el === bodyRoot ||
      el === doc.documentElement ||
      candidateSet.has(el) ||
      isNodeOrAncestorHiddenOrExtension(el, bodyRoot)
    ) {
      continue;
    }
    candidateSet.add(el);
  }

  const headerCandidates = [];
  for (const el of candidateSet) {
    let hasSelectedAncestor = false;
    let cur = el.parentElement ?? el.parentNode ?? null;
    while (cur && cur !== bodyRoot) {
      if (candidateSet.has(cur)) {
        hasSelectedAncestor = true;
        break;
      }
      cur = cur.parentElement ?? cur.parentNode ?? null;
    }
    if (!hasSelectedAncestor) {
      headerCandidates.push(el);
    }
  }

  for (const candidate of headerCandidates) {
    const res = extractDemographicsFromSegments(collectVisibleBannerSegments(candidate));
    if (res.genderText && res.ageYears !== null) {
      return {
        genderText: res.genderText,
        ageYears: res.ageYears,
        phrase: formatDemographicPhrase(res.genderText, res.ageYears),
      };
    }
    if (!genderText && res.genderText) {
      genderText = res.genderText;
    }
    if (ageYears === null && res.ageYears !== null) {
      ageYears = res.ageYears;
    }
    if (genderText && ageYears !== null) {
      return {
        genderText,
        ageYears,
        phrase: formatDemographicPhrase(genderText, ageYears),
      };
    }
  }

  if (bodyRoot) {
    const fallbackRes = extractDemographicsFromSegments(collectVisibleBannerSegments(bodyRoot));
    if (!genderText && fallbackRes.genderText) {
      genderText = fallbackRes.genderText;
    }
    if (ageYears === null && fallbackRes.ageYears !== null) {
      ageYears = fallbackRes.ageYears;
    }
  }

  return {
    genderText,
    ageYears,
    phrase: formatDemographicPhrase(genderText, ageYears),
  };
}

function hasSurgicalSwapMounted(container) {
  if (!container) {
    return false;
  }
  return hasAnyConsultationMarker(container, SURGICAL_SWAP_MARKER_LABELS);
}

/**
 * Waits asynchronously for HIS to unmount `"Hội chẩn thường"` and mount the 2-column
 * `"Hội chẩn thông qua mổ"` surgical layout after selecting `Loại hội chẩn`.
 * Observes `initialContainer` (when attached) with `{ childList: true, subtree: true }`
 * (no `attributes: true`), coalesces burst mutations via `requestAnimationFrame`
 * (or 16ms timer fallback), uses a 150ms default fallback poll, and cleans up on settle/abort.
 *
 * @param {Element | null} container
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   Observer?: typeof MutationObserver,
 *   containerGetter?: () => Element | null,
 *   timeoutMs?: number,
 *   pollIntervalMs?: number,
 *   signal?: AbortSignal
 * }} [deps]
 * @returns {Promise<{ ok: boolean, swapped: boolean, aborted?: boolean, timedOut?: boolean, container: Element | null }>}
 */
export function waitForConsultationSurgicalSwap(container, deps = {}) {
  const {
    doc = globalThis.document,
    win = globalThis.window,
    Observer = win?.MutationObserver ?? globalThis.MutationObserver,
    containerGetter,
    timeoutMs = DEFAULT_SWAP_TIMEOUT_MS,
    swapPollIntervalMs,
    signal,
  } = deps;

  const effectiveSwapPollMs =
    swapPollIntervalMs !== undefined &&
    Number.isFinite(Number(swapPollIntervalMs)) &&
    Number(swapPollIntervalMs) > 0
      ? Math.max(5, Math.floor(Number(swapPollIntervalMs)))
      : DEFAULT_SWAP_POLL_INTERVAL_MS;

  const initialContainer =
    container ??
    (typeof containerGetter === "function" ? containerGetter() : null) ??
    findConsultationContainer({ doc, win })?.container ??
    null;

  const initialParent = initialContainer?.parentElement ?? initialContainer?.parentNode ?? null;
  let trackedHadParent = Boolean(
    initialContainer && initialContainer.isConnected !== false && initialContainer.parentNode
  );
  const isContainerDetached = (el, hadParent = trackedHadParent) => {
    if (!el || el.isConnected === false) {
      return true;
    }
    if (el === doc?.body || el === doc?.documentElement) {
      return el.isConnected === false;
    }
    if (hadParent && !el.parentNode) {
      return true;
    }
    return false;
  };

  let trackedContainer = initialContainer;
  const resolveActiveContainer = () => {
    if (!isContainerDetached(trackedContainer, trackedHadParent)) {
      return trackedContainer;
    }
    const dynamic = typeof containerGetter === "function" ? containerGetter() : null;
    const reanchored = dynamic ?? findConsultationContainer({ doc, win })?.container ?? null;
    if (
      reanchored &&
      reanchored.isConnected !== false &&
      (reanchored !== trackedContainer || !isContainerDetached(reanchored, trackedHadParent))
    ) {
      trackedContainer = reanchored;
      trackedHadParent = Boolean(reanchored.parentNode);
      return trackedContainer;
    }
    return null;
  };

  if (hasSurgicalSwapMounted(initialContainer)) {
    return Promise.resolve({ ok: true, swapped: true, container: initialContainer });
  }

  if (signal?.aborted) {
    return Promise.resolve({
      ok: false,
      swapped: false,
      aborted: true,
      container: initialContainer,
    });
  }

  const rafFn =
    typeof win?.requestAnimationFrame === "function"
      ? win.requestAnimationFrame.bind(win)
      : typeof globalThis.requestAnimationFrame === "function"
        ? globalThis.requestAnimationFrame
        : null;
  const cafFn =
    typeof win?.cancelAnimationFrame === "function"
      ? win.cancelAnimationFrame.bind(win)
      : typeof globalThis.cancelAnimationFrame === "function"
        ? globalThis.cancelAnimationFrame
        : null;

  return new Promise((resolve) => {
    let settled = false;
    let observer = null;
    let observedTarget = null;
    let observedHadParent = false;
    let pollTimer = null;
    let timeoutTimer = null;
    let pendingRafId = null;
    let pendingRafKind = null;

    const cancelCoalescedCheck = () => {
      if (pendingRafId === null) {
        return;
      }
      if (pendingRafKind === "raf" && cafFn) {
        try {
          cafFn(pendingRafId);
        } catch {
          // Ignore cancelAnimationFrame errors on stub windows.
        }
      } else {
        clearTimeout(pendingRafId);
      }
      pendingRafId = null;
      pendingRafKind = null;
    };

    const disconnectObserver = () => {
      if (observer) {
        try {
          observer.disconnect();
        } catch {
          // Ignore disconnect errors.
        }
        observer = null;
      }
      observedTarget = null;
      observedHadParent = false;
    };

    const cleanup = () => {
      cancelCoalescedCheck();
      disconnectObserver();
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (signal && typeof signal.removeEventListener === "function") {
        signal.removeEventListener("abort", onAbort);
      }
    };

    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(result);
    };

    const attachObserver = (nextTarget) => {
      if (settled || typeof Observer !== "function" || !nextTarget) {
        return;
      }
      if (observer && observedTarget === nextTarget) {
        return;
      }
      disconnectObserver();
      try {
        const nextObserver = new Observer(scheduleCoalescedCheck);
        nextObserver.observe(nextTarget, {
          childList: true,
          subtree: true,
        });
        observer = nextObserver;
        observedTarget = nextTarget;
        observedHadParent = Boolean(nextTarget.parentNode);
      } catch {
        observer = null;
        observedTarget = null;
        observedHadParent = false;
      }
    };

    const checkMounted = () => {
      if (settled) {
        return;
      }
      try {
        if (signal?.aborted) {
          finish({
            ok: false,
            swapped: false,
            aborted: true,
            container: resolveActiveContainer() ?? trackedContainer,
          });
          return;
        }
        const active = resolveActiveContainer();
        if (active && hasSurgicalSwapMounted(active)) {
          finish({ ok: true, swapped: true, container: active });
          return;
        }

        const observedDetached =
          !observedTarget || isContainerDetached(observedTarget, observedHadParent);
        if (observedDetached || (active && active !== observedTarget)) {
          const nextObserveTarget =
            (active && !isContainerDetached(active, trackedHadParent) ? active : null) ??
            (initialParent && !isContainerDetached(initialParent, Boolean(initialParent.parentNode))
              ? initialParent
              : null) ??
            doc?.body ??
            doc?.documentElement ??
            null;
          if (nextObserveTarget && nextObserveTarget !== observedTarget) {
            attachObserver(nextObserveTarget);
          }
        }
      } catch (error) {
        finish({
          ok: false,
          swapped: false,
          error,
          container: trackedContainer,
        });
      }
    };

    const scheduleCoalescedCheck = () => {
      if (settled || pendingRafId !== null) {
        return;
      }
      if (rafFn) {
        pendingRafKind = "raf";
        pendingRafId = rafFn(() => {
          pendingRafId = null;
          pendingRafKind = null;
          checkMounted();
        });
      } else {
        pendingRafKind = "timeout";
        pendingRafId = setTimeout(() => {
          pendingRafId = null;
          pendingRafKind = null;
          checkMounted();
        }, 16);
      }
    };

    const onAbort = () => {
      try {
        finish({
          ok: false,
          swapped: false,
          aborted: true,
          container: resolveActiveContainer() ?? trackedContainer,
        });
      } catch (error) {
        finish({
          ok: false,
          swapped: false,
          aborted: true,
          error,
          container: trackedContainer,
        });
      }
    };

    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    const observeTarget = initialContainer ?? doc?.body ?? doc?.documentElement;
    attachObserver(observeTarget);

    pollTimer = setInterval(checkMounted, effectiveSwapPollMs);
    timeoutTimer = setTimeout(() => {
      try {
        const active = resolveActiveContainer();
        if (active && hasSurgicalSwapMounted(active)) {
          finish({ ok: true, swapped: true, container: active });
        } else {
          finish({
            ok: false,
            swapped: false,
            timedOut: true,
            container: active ?? trackedContainer,
          });
        }
      } catch (error) {
        finish({
          ok: false,
          swapped: false,
          error,
          container: trackedContainer,
        });
      }
    }, Math.max(10, timeoutMs));
  });
}

function isSameSelectedSingleValue(currentText, field) {
  const current = normalizeDomText(currentText);
  if (!current) {
    return false;
  }

  const code = normalizeDomText(field.matchCode || field.staff?.code || "");
  if (code) {
    const codeRegex = new RegExp(`^${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s*-\\s*|\\s|$)`, "i");
    if (codeRegex.test(current)) {
      return true;
    }
  }

  const candidates = [
    field.value,
    ...(Array.isArray(field.matchAliases) ? field.matchAliases : []),
  ]
    .map((val) => normalizeDomText(val))
    .filter(Boolean);

  for (const candidate of candidates) {
    if (field.exactMatch) {
      if (current.toLowerCase() === candidate.toLowerCase()) {
        return true;
      }
    } else if (stripVietnameseDiacritics(current) === stripVietnameseDiacritics(candidate)) {
      return true;
    }
  }

  return false;
}

function resolveEffectivePayload(options, doc, win) {
  const basePayload = options.payload
    ? {
        ...options.payload,
        triggers: Array.isArray(options.payload.triggers)
          ? options.payload.triggers.map((item) => ({ ...item }))
          : [],
        bodyFields: Array.isArray(options.payload.bodyFields)
          ? options.payload.bodyFields.map((item) => ({ ...item }))
          : [],
      }
    : buildConsultationAutofillPayload({
        demographics: options.demographics,
        department: options.department,
        staff: options.staff,
        patientRecord: options.patientRecord,
        settings: options.settings,
        jwtSigner: options.jwtSigner,
        staffCatalog: options.staffCatalog,
        nowMs: options.nowMs,
      });

  let demographics = basePayload.demographics ?? {
    genderText: null,
    ageYears: null,
    phrase: "...... tuổi",
  };

  if (!demographics.genderText || demographics.ageYears === null) {
    const domDemo = readConsultationDemographicsFromDom(doc, win);
    const mergedGender = demographics.genderText ?? domDemo.genderText;
    const mergedAge = demographics.ageYears ?? domDemo.ageYears;
    const mergedPhrase = formatDemographicPhrase(mergedGender, mergedAge);

    if (
      mergedGender !== demographics.genderText ||
      mergedAge !== demographics.ageYears ||
      mergedPhrase !== demographics.phrase
    ) {
      demographics = {
        genderText: mergedGender,
        ageYears: mergedAge,
        phrase: mergedPhrase,
      };
      const updatedSummary = buildConsultationPreOpSummaryText(mergedPhrase);
      basePayload.bodyFields = basePayload.bodyFields.map((field) =>
        field.key === "truocPt" ? { ...field, value: updatedSummary } : field
      );
      if (basePayload.fields?.truocPt) {
        basePayload.fields = {
          ...basePayload.fields,
          truocPt: { ...basePayload.fields.truocPt, value: updatedSummary },
        };
      }
      if (basePayload.fieldPayloads) {
        basePayload.fieldPayloads = {
          ...basePayload.fieldPayloads,
          truocPt: updatedSummary,
        };
      }
    }
  }

  basePayload.demographics = demographics;
  return basePayload;
}

function buildDepartmentTagMatcher(field) {
  const dept = field.department ?? {};
  const candidates = [
    field.value,
    dept.name,
    dept.shortName,
    dept.code,
    ...(Array.isArray(field.searchQueries) ? field.searchQueries : []),
  ]
    .map((val) => stripVietnameseDiacritics(normalizeDomText(val)))
    .filter(Boolean);

  return (tagText) => {
    const folded = stripVietnameseDiacritics(normalizeDomText(tagText));
    return Boolean(folded && candidates.includes(folded));
  };
}

function buildAbortedResponse({ filledCount, skippedCount, warnings, results }) {
  return {
    ok: false,
    code: "ABORTED",
    message: "Đã hủy tự động điền Biên bản hội chẩn.",
    filledCount,
    skippedCount,
    warningCount: warnings.length,
    warnings,
    results,
  };
}

function buildConsultationClosedResponse({ filledCount, skippedCount, warnings, results }) {
  return {
    ok: false,
    code: "CONSULTATION_CLOSED",
    message: "Màn hình Biên bản hội chẩn đã bị đóng trong quá trình điền.",
    filledCount,
    skippedCount,
    warningCount: warnings.length,
    warnings,
    results,
  };
}

function isConsultationContainerLive(container, doc, hadParent = false) {
  if (!container || container.isConnected === false) {
    return false;
  }
  const stopAt = doc?.body ?? doc?.documentElement ?? null;
  const isDocRoot = container === doc?.body || container === doc?.documentElement;
  if (!isDocRoot && hadParent && !container.parentNode) {
    return false;
  }
  let cur = container;
  let reachedStopAt = false;
  while (cur) {
    if (isFastElementHidden(cur)) {
      return false;
    }
    if (cur === stopAt) {
      reachedStopAt = true;
      break;
    }
    cur = cur.parentElement ?? cur.parentNode ?? null;
  }
  if (!isDocRoot && hadParent && stopAt && !reachedStopAt) {
    return false;
  }
  return true;
}

/**
 * Executes the two-phase HIS Consultation (`Hội chẩn thông qua mổ`) DOM autofill workflow:
 * 1. Phase A: `Cấp hội chẩn` ("Hội chẩn khoa") -> `Tiên lượng` ("Nặng") -> `Loại hội chẩn` ("Hội chẩn thông qua mổ")
 *    and waits asynchronously for the HIS surgical form DOM swap.
 * 2. Post-swap occupancy check & optional conflict resolution callback (`resolveConflictMode`).
 * 3. Phase B: `Mời khoa hội chẩn *` (multi-select), `Chủ trì *`, `Thư ký *`, `13. Phẫu thuật viên chính *`,
 *    `12. Loại PT *` ("Theo yêu cầu"), and surgical `<textarea>` templates.
 *
 * Strictly preserves read-only/pre-filled fields (`1. Chẩn đoán`, `3. Bệnh kèm theo`, `5. Nhóm máu`)
 * and NEVER queries or clicks `"Lưu"` / `"Lưu [F4]"` / `"Quay lại [ESC]"`.
 *
 * @param {{
 *   container?: Element | null,
 *   payload?: object,
 *   demographics?: object,
 *   department?: object,
 *   staff?: object,
 *   patientRecord?: object,
 *   settings?: object,
 *   jwtSigner?: object,
 *   staffCatalog?: object,
 *   mode?: "only_empty" | "fill_empty_only" | "overwrite_all",
 *   resolveConflictMode?: (inspection: object) => Promise<"only_empty" | "fill_empty_only" | "overwrite_all" | "cancel"> | string,
 *   deps?: object,
 *   doc?: Document,
 *   win?: Window,
 *   sleep?: (ms: number) => Promise<void>,
 *   timeoutMs?: number,
 *   swapTimeoutMs?: number,
 *   pollIntervalMs?: number,
 *   signal?: AbortSignal,
 *   Observer?: typeof MutationObserver,
 *   nowMs?: number | Date
 * }} [options]
 * @returns {Promise<object>}
 */
export async function autofillConsultationForm(options = {}) {
  const mergedDeps = {
    doc: options.doc ?? globalThis.document,
    win: options.win ?? globalThis.window,
    sleep: options.sleep ?? defaultSleep,
    timeoutMs: options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS,
    swapTimeoutMs: options.swapTimeoutMs ?? DEFAULT_SWAP_TIMEOUT_MS,
    pollIntervalMs: options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    signal: options.signal,
    Observer: options.Observer,
    ...(options.deps ?? {}),
  };

  const { doc, win, sleep, timeoutMs, swapTimeoutMs, pollIntervalMs, signal, Observer } =
    mergedDeps;

  if (signal?.aborted) {
    return buildAbortedResponse({
      filledCount: 0,
      skippedCount: 0,
      warnings: [],
      results: [],
    });
  }

  const explicitContainer = options.container ?? null;
  const initialFound =
    explicitContainer && explicitContainer.isConnected !== false
      ? { container: explicitContainer, mode: "custom" }
      : findConsultationContainer({ doc, win });

  if (!initialFound?.container) {
    return {
      ok: false,
      code: "CONSULTATION_NOT_OPEN",
      message: "Vui lòng mở màn hình Thêm mới / Chi tiết Biên bản hội chẩn trên HIS.",
      filledCount: 0,
      skippedCount: 0,
      warningCount: 0,
      warnings: [],
      results: [],
    };
  }

  let activeContainer = initialFound.container;
  let activeContainerHadParent = Boolean(activeContainer?.parentNode);
  const payload = resolveEffectivePayload(options, doc, win);

  const selectDeps = { doc, win, sleep, timeoutMs, pollIntervalMs, signal };
  const results = [];
  const warnings = [];
  let filledCount = 0;
  let skippedCount = 0;

  const refreshContainer = ({ force = false } = {}) => {
    const isDetached =
      !activeContainer ||
      activeContainer.isConnected === false ||
      (activeContainer !== doc?.body &&
        activeContainer !== doc?.documentElement &&
        activeContainerHadParent &&
        !activeContainer.parentNode);
    if (!force && !isDetached) {
      return activeContainer;
    }
    const latest = findConsultationContainer({ doc, win });
    if (latest?.container) {
      activeContainer = latest.container;
      activeContainerHadParent = Boolean(activeContainer.parentNode);
    }
    return activeContainer;
  };

  // Phase A: Ordered trigger selects before post-swap body inspection.
  let phaseALabelIndex =
    payload.triggers.length > 0
      ? buildLabelIndex(activeContainer, {
          skipHidden: true,
          normalizer: normalizeConsultationLabel,
          includeFolded: false,
          collectTexts: false,
        })
      : null;
  let phaseAIndexContainer = activeContainer;

  for (const trigger of payload.triggers) {
    if (signal?.aborted) {
      return buildAbortedResponse({ filledCount, skippedCount, warnings, results });
    }

    const prevContainer = activeContainer;
    activeContainer = refreshContainer();
    if (activeContainer !== phaseAIndexContainer || !phaseALabelIndex) {
      phaseALabelIndex = buildLabelIndex(activeContainer, {
        skipHidden: true,
        normalizer: normalizeConsultationLabel,
        includeFolded: false,
        collectTexts: false,
      });
      phaseAIndexContainer = activeContainer;
    }

    const triggerLabel = trigger.label ?? trigger.labelAliases?.[0] ?? trigger.key;
    const control =
      locateConsultationFieldControlFromIndex(phaseALabelIndex, activeContainer, trigger) ??
      (activeContainer !== prevContainer
        ? locateConsultationFieldControl(activeContainer, trigger)
        : null);
    if (!control) {
      const missingRes = {
        key: trigger.key,
        label: triggerLabel,
        status: "warning",
        code: "MISSING_CONTROL",
        message: `Không tìm thấy mục "${triggerLabel}" trên màn hình Hội chẩn.`,
      };
      results.push(missingRes);
      warnings.push(missingRes);
      continue;
    }

    const current = readConsultationControlValue(control, trigger.controlType);
    let triggerResult;

    if (isSameSelectedSingleValue(current.text, trigger)) {
      triggerResult = {
        key: trigger.key,
        label: triggerLabel,
        status: "filled",
        value: current.text,
        keptExisting: true,
      };
    } else {
      triggerResult = await writeSingleSelectField(
        control,
        { ...trigger, label: triggerLabel },
        selectDeps
      );
      if (triggerResult.status === "aborted") {
        return buildAbortedResponse({ filledCount, skippedCount, warnings, results });
      }
    }

    results.push(triggerResult);
    if (triggerResult.status === "filled") {
      filledCount += 1;
    } else if (triggerResult.status === "warning") {
      warnings.push(triggerResult);
    }

    if (trigger.triggersFormSwap && triggerResult.status === "filled") {
      const explicitSwapPollMs = options.swapPollIntervalMs ?? options.deps?.swapPollIntervalMs;
      const swapRes = await waitForConsultationSurgicalSwap(activeContainer, {
        doc,
        win,
        Observer,
        containerGetter: () => refreshContainer({ force: true }),
        timeoutMs: swapTimeoutMs,
        ...(explicitSwapPollMs !== undefined ? { swapPollIntervalMs: explicitSwapPollMs } : {}),
        signal,
      });

      if (swapRes.aborted) {
        return buildAbortedResponse({ filledCount, skippedCount, warnings, results });
      }
      if (swapRes.container) {
        activeContainer = swapRes.container;
        activeContainerHadParent = Boolean(activeContainer.parentNode);
      }
      if (!swapRes.ok) {
        const swapWarning = {
          key: trigger.key,
          label: triggerLabel,
          status: "warning",
          code: "SURGICAL_SWAP_TIMEOUT",
          message:
            "Chưa thấy biểu mẫu Hội chẩn thông qua mổ hiển thị đầy đủ sau khi đổi Loại hội chẩn.",
        };
        warnings.push(swapWarning);
      }
    }
  }

  // Post-swap occupancy check (only inspects surgical body controls after swap).
  activeContainer = refreshContainer();
  const inspection = inspectConsultationFormOccupancy(activeContainer);

  let effectiveMode = normalizeConflictMode(options.mode);
  if (inspection.hasOccupiedFields && typeof options.resolveConflictMode === "function") {
    const choice = await options.resolveConflictMode(inspection);
    if (
      signal?.aborted ||
      choice === CONFLICT_CHOICES.CANCEL ||
      choice === "cancel"
    ) {
      return {
        ok: true,
        status: "cancelled",
        message: "Đã hủy tự động điền Biên bản hội chẩn.",
        filledCount: 0,
        skippedCount: 0,
        warningCount: 0,
        warnings: [],
        results: [],
      };
    }
    effectiveMode = normalizeConflictMode(choice);
  }

  if (!isConsultationContainerLive(activeContainer, doc, activeContainerHadParent)) {
    return buildConsultationClosedResponse({ filledCount, skippedCount, warnings, results });
  }

  // Phase B: Header selects + 2-column surgical body controls.
  for (const field of payload.bodyFields) {
    if (signal?.aborted) {
      return buildAbortedResponse({ filledCount, skippedCount, warnings, results });
    }
    if (!isConsultationContainerLive(activeContainer, doc, activeContainerHadParent)) {
      return buildConsultationClosedResponse({ filledCount, skippedCount, warnings, results });
    }

    const fieldLabel = field.label ?? field.labelAliases?.[0] ?? field.key;
    const hasInspectedField = Boolean(
      inspection.fieldStates &&
        Object.prototype.hasOwnProperty.call(inspection.fieldStates, field.key)
    );
    const control = hasInspectedField
      ? inspection.controlsByKey?.[field.key] ?? null
      : locateConsultationFieldControl(activeContainer, field);

    if (!control) {
      if (field.optional === true) {
        // Silently ignore "Hội chẩn thường"-only fields when absent in surgical layout.
        continue;
      }
      const missingRes = {
        key: field.key,
        label: fieldLabel,
        status: "warning",
        code: "MISSING_CONTROL",
        message: `Không tìm thấy ô nhập liệu cho "${fieldLabel}".`,
      };
      results.push(missingRes);
      warnings.push(missingRes);
      continue;
    }

    if (control.disabled === true || hasClass(control, "ant-select-disabled") || hasClass(control, "ant-input-disabled")) {
      const skippedRes = {
        key: field.key,
        label: fieldLabel,
        status: "skipped",
        reason: "disabled",
      };
      results.push(skippedRes);
      skippedCount += 1;
      continue;
    }

    const currentOccupancy = readConsultationControlValue(control, field.controlType);

    if (field.fillMode === "if_empty_only") {
      if (!currentOccupancy.isEmpty) {
        results.push({
          key: field.key,
          label: fieldLabel,
          status: "skipped",
          reason: "occupied",
        });
        skippedCount += 1;
        continue;
      }
      if (field.value == null || field.value === "") {
        continue;
      }
    }

    if (
      effectiveMode === CONSULTATION_AUTOFILL_MODES.ONLY_EMPTY &&
      !currentOccupancy.isEmpty
    ) {
      results.push({
        key: field.key,
        label: fieldLabel,
        status: "skipped",
        reason: "occupied",
      });
      skippedCount += 1;
      continue;
    }

    let fieldResult;
    if (field.controlType === "multi_select") {
      if (!field.value && (!field.searchQueries || field.searchQueries.length === 0)) {
        fieldResult = {
          key: field.key,
          label: fieldLabel,
          status: "warning",
          code: "MISSING_DEPARTMENT",
          message: `Không xác định được khoa người bệnh cho "${fieldLabel}".`,
        };
      } else {
        const existingTags = getMultiTagItems(control);
        const matchesDept = buildDepartmentTagMatcher(field);
        const alreadyTagged = existingTags.find((tag) => matchesDept(tag.text));
        if (alreadyTagged) {
          fieldResult = {
            key: field.key,
            label: fieldLabel,
            status: "filled",
            value: alreadyTagged.text,
            keptExisting: true,
          };
        } else {
          fieldResult = await writeMultiSelectField(
            control,
            { ...field, label: fieldLabel },
            // Preserve any clinician-added departments while adding the patient's department tag.
            "add_if_missing",
            selectDeps
          );
        }
      }
    } else if (field.controlType === "single_select") {
      if (!field.value && (!field.searchQueries || field.searchQueries.length === 0)) {
        fieldResult = {
          key: field.key,
          label: fieldLabel,
          status: "warning",
          code: "MISSING_STAFF",
          message: `Chưa có thông tin nhân sự cho mục "${fieldLabel}".`,
        };
      } else if (isSameSelectedSingleValue(currentOccupancy.text, field)) {
        fieldResult = {
          key: field.key,
          label: fieldLabel,
          status: "filled",
          value: currentOccupancy.text,
          keptExisting: true,
        };
      } else {
        fieldResult = await writeSingleSelectField(
          control,
          { ...field, label: fieldLabel },
          selectDeps
        );
      }
    } else if (field.controlType === "textarea" || field.controlType === "text_input") {
      if (field.value == null) {
        continue;
      }
      fieldResult = writeTextControl(control, { ...field, label: fieldLabel }, selectDeps);
    } else {
      fieldResult = {
        key: field.key,
        label: fieldLabel,
        status: "warning",
        code: "UNSUPPORTED_CONTROL",
        message: `Loại control không được hỗ trợ: ${field.controlType}`,
      };
    }

    if (fieldResult.status === "aborted") {
      return buildAbortedResponse({ filledCount, skippedCount, warnings, results });
    }

    results.push(fieldResult);
    if (fieldResult.status === "filled") {
      filledCount += 1;
    } else if (fieldResult.status === "skipped") {
      skippedCount += 1;
    } else if (fieldResult.status === "warning") {
      warnings.push(fieldResult);
    }
  }

  return {
    ok: true,
    mode: effectiveMode,
    demographics: payload.demographics,
    department: payload.department,
    staff: payload.staff,
    filledCount,
    skippedCount,
    warningCount: warnings.length,
    warnings,
    results,
  };
}
