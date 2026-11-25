/**
 * Copies text to the clipboard with an HTTP-safe synchronous fallback for non-secure contexts
 * (e.g. `http://10.212.1.100:2320` where `window.isSecureContext === false`).
 *
 * @param {string} text
 * @param {{ doc?: Document, nav?: Navigator, win?: Window }} [deps]
 * @returns {Promise<boolean>}
 */
export async function copyTextToClipboard(
  text,
  { doc = globalThis.document, nav = globalThis.navigator, win = globalThis.window } = {}
) {
  const value = String(text ?? "");

  if (win?.isSecureContext && typeof nav?.clipboard?.writeText === "function") {
    try {
      await nav.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to execCommand fallback if Clipboard API is rejected.
    }
  }

  if (!doc || typeof doc.createElement !== "function" || typeof doc.execCommand !== "function") {
    return false;
  }

  const container = doc.body ?? doc.documentElement;
  if (!container || typeof container.appendChild !== "function") {
    return false;
  }

  const textArea = doc.createElement("textarea");
  textArea.value = value;
  textArea.readOnly = true;
  textArea.setAttribute?.("readonly", "");
  if (textArea.style) {
    textArea.style.position = "fixed";
    textArea.style.top = "0";
    textArea.style.left = "0";
    textArea.style.opacity = "0";
    textArea.style.pointerEvents = "none";
  }

  container.appendChild(textArea);
  try {
    textArea.focus?.();
    textArea.select?.();
    textArea.setSelectionRange?.(0, value.length);
    return Boolean(doc.execCommand("copy"));
  } catch {
    return false;
  } finally {
    textArea.remove?.() ?? container.removeChild?.(textArea);
  }
}
