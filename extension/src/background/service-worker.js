import { HIS_ALLOWED_API_ORIGINS } from "../shared/constants.js";
import { captureBearerFromHeaders, createMessageHandler } from "./his-api-service.js";

const WEB_REQUEST_URL_FILTERS = [...HIS_ALLOWED_API_ORIGINS].map(
  (origin) => `${origin}/api/*`
);

// Register MV3 listeners synchronously at the top level of the Service Worker.
chrome.webRequest.onSendHeaders.addListener(
  (details) => {
    captureBearerFromHeaders(details?.requestHeaders, undefined, {
      requestUrl: details?.url,
    }).catch(() => {});
  },
  { urls: WEB_REQUEST_URL_FILTERS, types: ["xmlhttprequest"] },
  ["requestHeaders", "extraHeaders"]
);

chrome.runtime.onMessage.addListener(createMessageHandler());
