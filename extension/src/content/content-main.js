import { copyTextToClipboard } from "./clipboard.js";
import { createFloatingWidget } from "./floating-widget.js";
import { observeSpaRouteChanges } from "./spa-router.js";

/**
 * Initializes the HIS Surgery Quick-View content UI and SPA route watcher.
 *
 * @param {{
 *   doc?: Document,
 *   win?: Window,
 *   nav?: Navigator,
 *   runtime?: typeof chrome.runtime
 * }} [deps]
 * @returns {() => void} Cleanup function
 */
export function initContentApp({
  doc = globalThis.document,
  win = globalThis.window,
  nav = globalThis.navigator,
  runtime = globalThis.chrome?.runtime,
} = {}) {
  let activePatientId = null;
  let fetchSequence = 0;

  const widget = createFloatingWidget({
    doc,
    onCopy: (text) => copyTextToClipboard(text, { doc, nav, win }),
    onFetch: (patientId) => {
      const requestSeq = ++fetchSequence;
      if (!runtime || typeof runtime.sendMessage !== "function") {
        widget.setError("Không thể kết nối tới extension background.");
        return;
      }

      Promise.resolve(
        runtime.sendMessage({
          type: "GET_LATEST_SURGERY",
          nbDotDieuTriId: patientId,
        })
      )
        .then((response) => {
          // Ignore stale responses if the user navigated to another patient mid-flight.
          if (requestSeq !== fetchSequence || activePatientId !== patientId) {
            return;
          }
          if (response?.ok && response.data) {
            widget.setResult(response.data);
          } else {
            widget.setError(
              response?.message || "Không thể tải phiếu phẫu thuật.",
              response?.code
            );
          }
        })
        .catch((error) => {
          if (requestSeq !== fetchSequence || activePatientId !== patientId) {
            return;
          }
          widget.setError(error?.message || "Lỗi giao tiếp với Service Worker.");
        });
    },
  });

  const stopObserving = observeSpaRouteChanges(
    ({ patientId }) => {
      if (patientId !== activePatientId) {
        fetchSequence += 1;
      }
      activePatientId = patientId;
      if (patientId) {
        widget.setPatientId(patientId);
      } else {
        widget.hide();
      }
    },
    { win, doc }
  );

  return () => {
    stopObserving();
    widget.destroy();
  };
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  initContentApp();
}
