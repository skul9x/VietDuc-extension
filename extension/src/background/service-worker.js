import { HIS_API_ORIGIN } from "../shared/constants.js";
import { captureBearerFromHeaders, createMessageHandler } from "./his-api-service.js";

// Register MV3 listeners synchronously at the top level of the Service Worker.
chrome.webRequest.onSendHeaders.addListener(
  (details) => {
    captureBearerFromHeaders(details?.requestHeaders).catch(() => {});
  },
  { urls: [`${HIS_API_ORIGIN}/api/*`] },
  ["requestHeaders", "extraHeaders"]
);

chrome.runtime.onMessage.addListener(createMessageHandler());
