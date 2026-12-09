# Live Chrome QA Checklist — v5.11 External HIS Domain Migration (`https://his.vduh.org`)

**Origins under test:**
- LAN HIS Web + API: `http://10.212.1.100:2320` -> `http://10.212.1.100:2301`
- External HIS (split API): `https://his.vduh.org` -> `https://api-his.vduh.org/api/his/v1/*`

> Build the production MV3 bundle first with `npm --prefix extension run build`, then reload `extension/dist/` in `chrome://extensions` (**Developer mode** -> **Load unpacked** or **Reload**).

---

## 1. Reload `extension/dist/`, Same-Origin API Capture & Popup Status
- [ ] **Check 1.1 (Build & Load `extension/dist/` in `chrome://extensions`):**
  - Run `npm --prefix extension run build` and verify `validateDistBundle()` succeeds with zero errors.
  - Open `chrome://extensions`, enable **Developer mode**, and load or reload `extension/dist/`.
  - Open **Details** -> **Site access** and confirm only `http://10.212.1.100:2320/*`, `http://10.212.1.100:2301/*`, `https://his.vduh.org/*`, and `https://api-his.vduh.org/*` are listed.
- [ ] **Check 1.2 (External HIS `https://his.vduh.org` Network & Popup Verification):**
  - Navigate to a patient detail or consultation route on `https://his.vduh.org` and press `F5` so `chrome.webRequest` captures the Bearer token from `https://api-his.vduh.org/api/*`.
  - Open DevTools -> **Network** (and Service Worker **Network**): verify extension API requests target `https://api-his.vduh.org/api/his/v1/*` cleanly.
  - Open the Toolbar Popup: verify the origin chip displays **`his.vduh.org`** with **`Đã kết nối HIS`** (signer badge active) and `#auth-error-banner` stays hidden.
- [ ] **Check 1.3 (LAN HIS `http://10.212.1.100:2320` Regression):**
  - Repeat on `http://10.212.1.100:2320`, press `F5`, open DevTools -> **Network**, and confirm API traffic routes to `http://10.212.1.100:2301/api/his/v1/*` while the Popup displays origin chip **`10.212.1.100`** + **`Đã kết nối HIS`**.

---

## 2. Parallel 2-Tab Origin Isolation (`http://10.212.1.100:2320` + `https://his.vduh.org`)
- [ ] **Check 2.1 (Independent Session Tokens & Caches):**
  - Open `http://10.212.1.100:2320` in Tab A and `https://his.vduh.org` in Tab B simultaneously.
  - Verify Tab A requests carry the LAN Bearer token to `http://10.212.1.100:2301/api/his/v1/*` and Tab B requests carry the external Bearer token to `https://api-his.vduh.org/api/his/v1/*`.
  - Verify expiring/clearing the token on one origin (e.g. `401` on `https://his.vduh.org`) shows the reconnect alert only on that origin without evicting the active LAN session on `http://10.212.1.100:2320`.
- [ ] **Check 2.2 (Shared Clinician Settings in `chrome.storage.local`):**
  - Change a clinician preference in Popup **⚙️ Cài đặt** on Tab B (`https://his.vduh.org`) and open Popup on Tab A (`http://10.212.1.100:2320`): verify shared local settings remain synchronized.

---

## 3. HTTPS vs HTTP Address Clipboard Copy Parity
- [ ] **Check 3.1 (HTTPS Clipboard API on `https://his.vduh.org`):**
  - On a patient route at `https://his.vduh.org`, click **Copy** next to `#patient-address-value` in the Popup (`window.isSecureContext === true`, using `navigator.clipboard.writeText`).
  - Verify button text switches to `Đã copy!` for 1500 ms and pasting produces the exact patient address.
- [ ] **Check 3.2 (HTTP Fallback on `http://10.212.1.100:2320`):**
  - Repeat on `http://10.212.1.100:2320` (`window.isSecureContext === false`, falling back to `document.execCommand("copy")`).
  - Verify `Đã copy!` feedback renders cleanly and pasting produces the exact patient address.

---

## 4. Legacy Domain Removal Verification (`https://his.vdug.org`)
- [ ] **Check 4.1 (Zero Match & Zero Injection on Legacy Host):**
  - Confirm `https://his.vdug.org` does **not** appear in `chrome://extensions` Site access or `extension/dist/manifest.json`.
  - Opening or reloading `https://his.vdug.org` does not trigger `chrome.webRequest` Bearer capture, does not inject the content script, and causes the Toolbar Popup to report an unsupported HIS origin.

---

## 5. Sign-Off
| Check Group | `http://10.212.1.100:2320` (`dist/`) | `https://his.vduh.org` (`dist/`) | Reviewer | Date |
| --- | --- | --- | --- | --- |
| 1. `extension/dist/` Reload, `/api/his/v1/*` Network & Popup Status | [ ] | [ ] | | |
| 2. Parallel 2-Tab Origin Isolation & Shared Settings | [ ] | [ ] | | |
| 3. HTTPS (`navigator.clipboard.writeText`) vs HTTP (`execCommand`) Copy | [ ] | [ ] | | |
| 4. Legacy `https://his.vdug.org` Rejection & Site Access Check | [ ] | [ ] | | |
