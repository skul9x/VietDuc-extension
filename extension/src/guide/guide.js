import { filterGuideEntries, normalizeGuideHash } from "./guide-search.js";

const HASH_HIGHLIGHT_MS = 1800;
const SCROLL_SPY_ROOT_MARGIN = "-15% 0px -65% 0px";

/**
 * Finds the nearest enclosing `<details>` ancestor (including `el` itself) without
 * requiring `Element.prototype.closest()` so lightweight DOM stubs stay compatible.
 */
function findEnclosingDetails(el) {
  let cursor = el;
  while (cursor) {
    if (String(cursor.tagName || "").toUpperCase() === "DETAILS") {
      return cursor;
    }
    cursor = cursor.parentElement || cursor.parentNode || null;
  }
  return null;
}

/**
 * Finds the nearest enclosing `[data-guide-section]` ancestor (including `el` itself).
 */
function findOwningSectionId(el) {
  let cursor = el;
  while (cursor) {
    const sectionId =
      typeof cursor.getAttribute === "function"
        ? cursor.getAttribute("data-guide-section")
        : cursor.dataset?.guideSection;
    if (sectionId) {
      return String(sectionId);
    }
    cursor = cursor.parentElement || cursor.parentNode || null;
  }
  return "";
}

function prefersReducedMotion(win) {
  try {
    return Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

function isFormControlElement(el) {
  if (!el) {
    return false;
  }
  const tag = String(el.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
}

/**
 * Initializes the standalone User Guide page controller.
 * Accepts injectable `{ doc, win, IntersectionObserverImpl }` for Node unit tests.
 */
export function initGuidePage(options = {}) {
  const doc = options.doc || (typeof document !== "undefined" ? document : null);
  const win = options.win || (typeof window !== "undefined" ? window : null);
  const IntersectionObserverImpl =
    options.IntersectionObserverImpl !== undefined
      ? options.IntersectionObserverImpl
      : win?.IntersectionObserver;

  if (!doc || !win) {
    return null;
  }

  const mainEl = doc.getElementById("guide-main");
  if (!mainEl) {
    return null;
  }

  const searchInput = doc.getElementById("guide-search-input");
  const searchClearBtn = doc.getElementById("guide-search-clear-btn");
  const searchStatus = doc.getElementById("guide-search-status");
  const searchEmpty = doc.getElementById("guide-search-empty");
  const searchResetBtn = doc.getElementById("guide-search-reset-btn");
  const printBtn = doc.getElementById("guide-print-btn");
  const mobileToc = doc.getElementById("guide-mobile-toc");

  const sectionEls = Array.from(doc.querySelectorAll("[data-guide-section]"));
  const searchableEls = Array.from(doc.querySelectorAll("[data-guide-searchable]"));
  const tocLinks = Array.from(doc.querySelectorAll(".guide-toc-link"));
  const detailsEls = Array.from(doc.querySelectorAll("details"));

  // Index searchable nodes once at boot.
  const searchEntries = searchableEls.map((el, index) => {
    const id = el.id || `guide-searchable-${index}`;
    const keywords =
      (typeof el.getAttribute === "function" && el.getAttribute("data-search-keywords")) ||
      el.dataset?.searchKeywords ||
      "";
    const sectionId = findOwningSectionId(el);
    return {
      id,
      el,
      sectionId,
      isDetails: String(el.tagName || "").toUpperCase() === "DETAILS",
      text: `${el.textContent || ""} ${keywords}`.trim(),
    };
  });

  const entryById = new Map(searchEntries.map((entry) => [entry.id, entry]));

  let searchActive = false;
  let preSearchOpenState = new Map();
  let printClosedDetails = new Set();
  let highlightTimer = null;
  let highlightedEl = null;
  let observer = null;

  function setActiveTocSection(sectionId) {
    if (!sectionId) {
      return;
    }
    for (const link of tocLinks) {
      const linkSection =
        (typeof link.getAttribute === "function" && link.getAttribute("data-section-id")) ||
        link.dataset?.sectionId ||
        "";
      if (linkSection === sectionId) {
        link.setAttribute?.("aria-current", "location");
      } else {
        link.removeAttribute?.("aria-current");
      }
    }
    if (mobileToc && mobileToc.value !== sectionId) {
      mobileToc.value = sectionId;
    }
  }

  function snapshotDetailsOpenState() {
    const state = new Map();
    for (const details of detailsEls) {
      state.set(details, Boolean(details.open));
    }
    return state;
  }

  function restoreDetailsOpenState() {
    if (preSearchOpenState.size === 0) {
      return;
    }
    for (const [details, wasOpen] of preSearchOpenState.entries()) {
      details.open = wasOpen;
    }
    preSearchOpenState.clear();
  }

  function applySearch(rawQuery) {
    const result = filterGuideEntries(searchEntries, rawQuery);
    const wasActive = searchActive;
    searchActive = result.active;

    if (searchActive && !wasActive) {
      preSearchOpenState = snapshotDetailsOpenState();
    } else if (!searchActive && wasActive) {
      restoreDetailsOpenState();
    }

    const sectionMatchCounts = new Map();
    for (const section of sectionEls) {
      const sectionId =
        (typeof section.getAttribute === "function" && section.getAttribute("data-guide-section")) ||
        section.dataset?.guideSection ||
        "";
      sectionMatchCounts.set(sectionId, 0);
    }

    for (const entry of searchEntries) {
      const matched = result.matchedIds.has(entry.id);
      entry.el.hidden = searchActive ? !matched : false;
      if (matched) {
        sectionMatchCounts.set(
          entry.sectionId,
          (sectionMatchCounts.get(entry.sectionId) || 0) + 1
        );
        if (searchActive && entry.isDetails) {
          entry.el.open = true;
        }
      }
    }

    for (const section of sectionEls) {
      const sectionId =
        (typeof section.getAttribute === "function" && section.getAttribute("data-guide-section")) ||
        section.dataset?.guideSection ||
        "";
      section.hidden = searchActive ? (sectionMatchCounts.get(sectionId) || 0) === 0 : false;
    }

    if (searchClearBtn) {
      searchClearBtn.hidden = !searchActive;
    }
    if (searchEmpty) {
      searchEmpty.hidden = !(searchActive && result.matchedCount === 0);
    }
    if (searchStatus) {
      if (!searchActive) {
        searchStatus.textContent = "";
      } else if (result.matchedCount === 0) {
        searchStatus.textContent = "Không tìm thấy kết quả";
      } else {
        searchStatus.textContent = `Tìm thấy ${result.matchedCount} mục phù hợp`;
      }
    }

    return result;
  }

  function clearSearch() {
    if (searchInput) {
      searchInput.value = "";
    }
    return applySearch("");
  }

  function clearHighlight() {
    if (highlightTimer !== null) {
      win.clearTimeout?.(highlightTimer);
      highlightTimer = null;
    }
    if (highlightedEl?.classList?.remove) {
      highlightedEl.classList.remove("is-hash-target");
    }
    highlightedEl = null;
  }

  function applyHashTarget(rawHash = win.location?.hash || "") {
    const hashId = normalizeGuideHash(rawHash);
    if (!hashId) {
      return false;
    }

    const target = doc.getElementById(hashId);
    if (!target) {
      return false;
    }

    // Clear conflicting active search if it hides the target or its enclosing section.
    const owningSectionId = findOwningSectionId(target);
    const owningSection = owningSectionId ? doc.getElementById(owningSectionId) : null;
    if (searchActive && (target.hidden || owningSection?.hidden)) {
      clearSearch();
    }

    const enclosingDetails = findEnclosingDetails(target);
    if (enclosingDetails) {
      enclosingDetails.open = true;
    }

    if (owningSectionId) {
      setActiveTocSection(owningSectionId);
    }

    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({
        behavior: prefersReducedMotion(win) ? "auto" : "smooth",
        block: "start",
      });
    }

    clearHighlight();
    if (target.classList?.add) {
      target.classList.add("is-hash-target");
      highlightedEl = target;
      if (typeof win.setTimeout === "function") {
        highlightTimer = win.setTimeout(() => {
          clearHighlight();
        }, HASH_HIGHLIGHT_MS);
      }
    }

    return true;
  }

  // Event handlers
  const handleSearchInput = () => {
    applySearch(searchInput?.value || "");
  };

  const handleClearClick = () => {
    clearSearch();
    searchInput?.focus?.();
  };

  const handleResetClick = () => {
    clearSearch();
    searchInput?.focus?.();
  };

  const handlePrintClick = () => {
    win.print?.();
  };

  const handleMobileTocChange = () => {
    const targetId = normalizeGuideHash(mobileToc?.value || "");
    if (!targetId) {
      return;
    }
    if (win.location && win.location.hash !== `#${targetId}`) {
      win.location.hash = `#${targetId}`;
    }
    applyHashTarget(`#${targetId}`);
  };

  const handleKeyDown = (event) => {
    if (!event) {
      return;
    }
    if (event.key === "/") {
      if (isFormControlElement(doc.activeElement)) {
        return;
      }
      event.preventDefault?.();
      searchInput?.focus?.();
      return;
    }
    if (event.key === "Escape") {
      const hasQuery = Boolean(searchInput?.value || searchActive);
      if (hasQuery) {
        event.preventDefault?.();
        clearSearch();
      } else if (doc.activeElement === searchInput) {
        searchInput?.blur?.();
      }
    }
  };

  const handleHashChange = () => {
    applyHashTarget(win.location?.hash || "");
  };

  const handleBeforePrint = () => {
    printClosedDetails = new Set();
    for (const details of detailsEls) {
      if (!details.open) {
        printClosedDetails.add(details);
        details.open = true;
      }
    }
  };

  const handleAfterPrint = () => {
    for (const details of printClosedDetails) {
      details.open = false;
    }
    printClosedDetails.clear();
  };

  const handlePageHide = () => {
    cleanup();
  };

  // Wire listeners
  searchInput?.addEventListener?.("input", handleSearchInput);
  searchClearBtn?.addEventListener?.("click", handleClearClick);
  searchResetBtn?.addEventListener?.("click", handleResetClick);
  printBtn?.addEventListener?.("click", handlePrintClick);
  mobileToc?.addEventListener?.("change", handleMobileTocChange);
  doc.addEventListener?.("keydown", handleKeyDown);
  win.addEventListener?.("hashchange", handleHashChange);
  win.addEventListener?.("beforeprint", handleBeforePrint);
  win.addEventListener?.("afterprint", handleAfterPrint);
  win.addEventListener?.("pagehide", handlePageHide);

  // Scroll-spy via IntersectionObserver (gracefully skipped when absent)
  if (typeof IntersectionObserverImpl === "function" && sectionEls.length > 0) {
    try {
      observer = new IntersectionObserverImpl(
        (entries) => {
          for (const entry of entries || []) {
            if (!entry?.isIntersecting) {
              continue;
            }
            const target = entry.target;
            const sectionId =
              (typeof target?.getAttribute === "function" &&
                target.getAttribute("data-guide-section")) ||
              target?.dataset?.guideSection ||
              target?.id ||
              "";
            if (sectionId) {
              setActiveTocSection(sectionId);
            }
          }
        },
        {
          rootMargin: SCROLL_SPY_ROOT_MARGIN,
          threshold: 0,
        }
      );
      for (const section of sectionEls) {
        observer.observe(section);
      }
    } catch {
      observer = null;
    }
  }

  // Initial state: apply hash if present, else highlight first section.
  if (!applyHashTarget(win.location?.hash || "") && sectionEls.length > 0) {
    const firstId =
      (typeof sectionEls[0].getAttribute === "function" &&
        sectionEls[0].getAttribute("data-guide-section")) ||
      sectionEls[0].dataset?.guideSection ||
      "";
    if (firstId) {
      setActiveTocSection(firstId);
    }
  }

  function cleanup() {
    clearHighlight();
    if (observer && typeof observer.disconnect === "function") {
      observer.disconnect();
    }
    observer = null;
    searchInput?.removeEventListener?.("input", handleSearchInput);
    searchClearBtn?.removeEventListener?.("click", handleClearClick);
    searchResetBtn?.removeEventListener?.("click", handleResetClick);
    printBtn?.removeEventListener?.("click", handlePrintClick);
    mobileToc?.removeEventListener?.("change", handleMobileTocChange);
    doc.removeEventListener?.("keydown", handleKeyDown);
    win.removeEventListener?.("hashchange", handleHashChange);
    win.removeEventListener?.("beforeprint", handleBeforePrint);
    win.removeEventListener?.("afterprint", handleAfterPrint);
    win.removeEventListener?.("pagehide", handlePageHide);
  }

  return {
    applySearch,
    clearSearch,
    applyHashTarget,
    setActiveTocSection,
    cleanup,
    entryCount: entryById.size,
  };
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.getElementById("guide-main")) {
    initGuidePage();
  }
}
