/**
 * Signing actions (Tờ bìa / Chuyển tuyến) now require an explicit confirmation step.
 * After clicking a sign button, tests call `confirmSign(button)` to press "Xác nhận"
 * in the same DOM tree (widget Shadow DOM or popup document).
 *
 * No-op when no confirmation is pending (e.g. the clicked button was disabled/busy).
 *
 * @param {{ parentNode?: object | null } | null | undefined} clickedEl
 */
export function confirmSign(clickedEl) {
  if (!clickedEl) {
    return;
  }
  let root = clickedEl;
  while (root.parentNode) {
    root = root.parentNode;
  }
  const [yesBtn] = root.queryAll(
    (node) =>
      node.id === "sign-confirm-yes" ||
      String(node.className ?? "")
        .split(/\s+/)
        .includes("sign-confirm-yes")
  );
  if (yesBtn && !yesBtn.disabled) {
    yesBtn.click();
  }
}
