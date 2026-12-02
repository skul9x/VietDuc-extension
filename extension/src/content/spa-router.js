import { parseHisRoute } from "../shared/url-parser.js";

/**
 * Observes client-side SPA URL changes and emits parsed route metadata
 * `{ url, patientId, consultationId, routeType, webOrigin, apiOrigin }`
 * whenever the URL, `patientId`, `consultationId`, or `routeType` changes.
 *
 * Uses `window.navigation` (`navigatesuccess`) when available, plus `popstate`
 * and a `MutationObserver` fallback for routers using `history.pushState`.
 *
 * @param {(route: {
 *   url: string,
 *   patientId: string | null,
 *   consultationId: string | null,
 *   routeType: string | null,
 *   webOrigin: string | null,
 *   apiOrigin: string | null
 * }) => void} onRouteChange
 * @param {{ win?: Window, doc?: Document, Observer?: typeof MutationObserver }} [deps]
 * @returns {() => void} Cleanup function that detaches all listeners and observers.
 */
export function observeSpaRouteChanges(
  onRouteChange,
  {
    win = globalThis.window,
    doc = globalThis.document,
    Observer = globalThis.MutationObserver,
  } = {}
) {
  if (typeof onRouteChange !== "function") {
    throw new TypeError("onRouteChange callback must be a function");
  }

  let active = true;
  let lastUrl = null;
  let lastPatientId = undefined;
  let lastConsultationId = undefined;
  let lastRouteType = undefined;

  const evaluateRoute = () => {
    if (!active) {
      return;
    }
    const currentUrl = win?.location?.href ?? "";
    const route = parseHisRoute(currentUrl);
    if (
      currentUrl !== lastUrl ||
      route.patientId !== lastPatientId ||
      route.consultationId !== lastConsultationId ||
      route.routeType !== lastRouteType
    ) {
      lastUrl = currentUrl;
      lastPatientId = route.patientId;
      lastConsultationId = route.consultationId;
      lastRouteType = route.routeType;
      onRouteChange({
        url: currentUrl,
        patientId: route.patientId,
        consultationId: route.consultationId,
        routeType: route.routeType,
        webOrigin: route.webOrigin,
        apiOrigin: route.apiOrigin,
      });
    }
  };

  evaluateRoute();

  const navigation = win?.navigation;
  if (navigation && typeof navigation.addEventListener === "function") {
    navigation.addEventListener("navigatesuccess", evaluateRoute);
  }

  if (win && typeof win.addEventListener === "function") {
    win.addEventListener("popstate", evaluateRoute);
  }

  let observer = null;
  const targetNode = doc?.body ?? doc?.documentElement;
  if (typeof Observer === "function" && targetNode) {
    observer = new Observer(evaluateRoute);
    observer.observe(targetNode, { childList: true, subtree: true });
  }

  return () => {
    active = false;
    if (navigation && typeof navigation.removeEventListener === "function") {
      navigation.removeEventListener("navigatesuccess", evaluateRoute);
    }
    if (win && typeof win.removeEventListener === "function") {
      win.removeEventListener("popstate", evaluateRoute);
    }
    if (observer && typeof observer.disconnect === "function") {
      observer.disconnect();
    }
  };
}
