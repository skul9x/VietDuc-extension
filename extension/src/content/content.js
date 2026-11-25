// Thin MV3 content script loader importing ES module entrypoint.
(async () => {
  try {
    await import(chrome.runtime.getURL("src/content/content-main.js"));
  } catch (error) {
    console.error("[HIS Surgery Quick-View] Failed to load content module:", error);
  }
})();
