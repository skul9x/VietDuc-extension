import "./setup.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  COVER_SHEET_API_PATH,
  COVER_SHEET_FORM_CODE,
  COVER_SHEET_REPORT_CODE,
  COVER_SHEET_REPORT_ID,
  DISCHARGE_MODES,
  HIS_API_ORIGIN,
  HIS_VDUG_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  MUC_B_API_PATH,
  MUC_B_EXCLUDED_FORM_CODE,
  MUC_B_FORM_CODE,
  MUC_B_PHIEU_IN_QUERY,
  MUC_B_REPORT_CODE,
  MUC_B_REPORT_ID,
  PHIEU_IN_QUERY,
  REFERRAL_FORM_CODE,
  REFERRAL_REPORT_CODE,
  REFERRAL_REPORT_ID,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import {
  buildDischargePayload,
  buildTodayDischargeDateTimeText,
  DISCHARGE_FIELD_KEYS,
  DISCHARGE_FIELD_SPECS,
  resolveDoctorConfig,
} from "../src/shared/discharge-domain.js";
import { resolveReferralSignerFromCatalog } from "../src/shared/referral-domain.js";
import {
  buildCoverSheetEditorUrl,
  buildMucBEditorUrl,
  buildMucBPutPayload,
  buildMucBTrinhKyPayload,
  extractMucBSignStatus,
  flattenMucBDuLieu,
  selectMucBForm,
} from "../src/shared/cover-sheet-domain.js";
import {
  inspectDischargeModalOccupancy,
  locateFieldControl,
  readControlOccupancy,
} from "../src/content/discharge-modal-locator.js";
import {
  AUTOFILL_MODES,
  autofillDischargeModal,
  writeDateTimePickerField,
} from "../src/content/discharge-autofill-engine.js";
import {
  assignCoverSheetSigner,
  buildMucBEditorGetUrl,
  getCoverSheetStatus,
} from "../src/background/cover-sheet-service.js";
import {
  createMessageHandler,
  readBearerToken,
  writeBearerToken,
} from "../src/background/his-api-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const MUC_B_CAPTURE_DIR = path.join(REPO_ROOT, "gan-ki-muc-B");

function toBase64Url(utf8Text) {
  const bytes = new TextEncoder().encode(utf8Text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createFakeJwt(payloadObj) {
  const header = toBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = toBase64Url(JSON.stringify(payloadObj));
  return `${header}.${payload}.synthetic-signature`;
}

function createTrackedStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    _map: map,
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(map.entries());
      }
      const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
      const out = {};
      for (const key of list) {
        if (map.has(key)) {
          out[key] = map.get(key);
        }
      }
      return out;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items ?? {})) {
        map.set(key, value);
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) {
        map.delete(key);
      }
    },
  };
}

function parseCaptureResponseJson(filename) {
  const fullPath = path.join(MUC_B_CAPTURE_DIR, filename);
  if (!fs.existsSync(fullPath)) {
    return null;
  }
  const raw = fs.readFileSync(fullPath, "utf8");
  const idx = raw.indexOf("── RESPONSE BODY");
  return JSON.parse(raw.slice(raw.indexOf("{", idx)));
}

function parseCaptureRequestJson(filename) {
  const fullPath = path.join(MUC_B_CAPTURE_DIR, filename);
  if (!fs.existsSync(fullPath)) {
    return null;
  }
  const raw = fs.readFileSync(fullPath, "utf8");
  const reqIdx = raw.indexOf("--data-raw");
  const start = raw.indexOf("'{", reqIdx);
  const end = raw.indexOf("'\n", start);
  return JSON.parse(raw.slice(start + 1, end));
}

function createSyntheticMucBRecord(overrides = {}) {
  return {
    baoCaoId: 493,
    nbDotDieuTriId: "587722",
    soPhieu: "587722",
    tenNb: "PHẠM VĂN CHÚC",
    lichSuKy: null,
    dsCdChinhId: [13611],
    dsPhauThuat: [{ id: 20119758, tenDichVu: "[VD2]Kết hợp xương nẹp vít cột sống cổ lối sau" }],
    cdhaTdcn: { dsKetQua: null, hienThi: null, moTa: null, ten: "Chẩn đoán hình ảnh, nội soi, TDCN" },
    congThucMau: { dsKetQua: null, hienThi: null, moTa: null, ten: "Công thức máu" },
    giaiPhauBenh: { dsKetQua: null, hienThi: null, moTa: null, ten: "Giải phẫu bệnh" },
    sanKhoa: {
      apgar1: null,
      apgar10: null,
      apgar5: null,
      banhRau: null,
      bienPhapTranhThai: null,
      cachSoRau: null,
      canNang: null,
      canNangRau: null,
      chanDoanSauPhauThuat: null,
      chanDoanTruocPhauThuat: null,
      chieuCao: null,
      coChayMauSauMo: null,
      coHauMon: null,
      coTuCung: null,
      cuongRauDai: null,
      dacDiemRau: null,
      donThai: null,
      ketLuan: null,
      ketQua: null,
      ketQuaDieuTri: null,
      ketQuaRau: null,
      khamLaiBatThuong: null,
      khamLaiHenNgay: null,
      kiemSoatTuCung: null,
      luongMauMat: null,
      lyDoCanThiep: null,
      lyDoNhapVien: null,
      matMang: null,
      matMui: null,
      nguoiTheoDoiId: null,
      nguyenNhanPhauThuat: null,
      phuongPhapDe: null,
      phuongPhapKhau: null,
      phuongPhapPhaThai: null,
      rauCuonCo: null,
      soMuiKhau: null,
      taiBien: null,
      tangSinhMon: null,
      tatBamSinh: null,
      tatBamSinhChiTiet: null,
      tenDiTatBamSinh: null,
      thoiGianCoSo: null,
      thoiGianDe: null,
      thoiGianRauSo: null,
      thoiGianVaoBuongDe: null,
      tinhHinhPhauThuat: null,
      tinhTrang: null,
      tinhTrangSauPhaThai: null,
      tuoiThai: null,
      vongDau: null,
    },
    sinhHoaMau: { dsKetQua: null, hienThi: null, moTa: null, ten: "Sinh hóa máu" },
    viSinh: { dsKetQua: null, hienThi: null, moTa: null, ten: "Vi sinh" },
    xetNghiemKhac: { dsKetQua: null, hienThi: null, moTa: null, ten: "Xét nghiệm khác" },
    ...overrides,
  };
}

/**
 * Self-contained DOM & AntD v4 modal + DatePicker + Select + rc-virtual-list stub harness.
 */
function createDischargeDomHarness({ withDatePickerOkButton = true, initialDischargeTime = "" } = {}) {
  const dispatchedEvents = [];
  let modalOpen = true;
  let pickerOpen = false;
  let activeSelectDropdown = null;
  let activeElement = null;

  class StubEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.composed = Boolean(init.composed);
      this.defaultPrevented = false;
      this.target = null;
      this.currentTarget = null;
      Object.assign(this, init);
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
    stopPropagation() {
      this._stopped = true;
    }
  }
  class StubInputEvent extends StubEvent {}
  class StubKeyboardEvent extends StubEvent {}
  class StubMouseEvent extends StubEvent {}
  class StubFocusEvent extends StubEvent {}
  class StubClipboardEvent extends StubEvent {}
  class StubDataTransfer {
    constructor() {
      this._map = new Map();
    }
    setData(k, v) {
      this._map.set(k, String(v));
    }
    getData(k) {
      return this._map.get(k) ?? "";
    }
  }

  function matchesCompound(el, compound) {
    let rest = compound.trim();
    const tagMatch = rest.match(/^[a-zA-Z0-9_-]+/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    const classMatches = [...rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
    for (const m of classMatches) {
      if (!el.classList.contains(m[1])) return false;
    }
    rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, "");
    const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
    for (const m of attrMatches) {
      const actual = el.getAttribute(m[1]);
      if (actual === null) return false;
      if (m[2] !== undefined && actual !== m[2]) return false;
    }
    rest = rest.replace(/\[[^\]]+\]/g, "");
    return rest === "";
  }

  function matchesSelector(el, selector) {
    if (selector.includes(",")) {
      return selector.split(",").some((part) => matchesSelector(el, part));
    }
    const trimmed = selector.trim();
    if (!trimmed) return false;
    if (trimmed === "*") return true;
    if (trimmed.includes(">")) {
      const parts = trimmed.split(">").map((s) => s.trim());
      if (!matchesCompound(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        if (!cur || !matchesCompound(cur, parts[i])) return false;
        cur = cur.parentElement;
      }
      return true;
    }
    const parts = trimmed.split(/\s+/);
    if (parts.length > 1) {
      if (!matchesCompound(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      let idx = parts.length - 2;
      while (cur && idx >= 0) {
        if (matchesCompound(cur, parts[idx])) idx -= 1;
        cur = cur.parentElement;
      }
      return idx < 0;
    }
    return matchesCompound(el, trimmed);
  }

  class StubElement {
    constructor(tagName, ownerDocument) {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDocument;
      this._childNodes = [];
      this._attrs = new Map();
      this._listeners = new Map();
      this._parent = null;
      this._classList = new Set();
      this._value = "";
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.classList = {
        add: (...names) => names.forEach((n) => this._classList.add(n)),
        remove: (...names) => names.forEach((n) => this._classList.delete(n)),
        contains: (name) => this._classList.has(name),
      };
    }
    get id() {
      return this._attrs.get("id") ?? "";
    }
    set id(v) {
      this._attrs.set("id", String(v));
    }
    get className() {
      return Array.from(this._classList).join(" ");
    }
    set className(v) {
      this._classList = new Set(String(v).split(/\s+/).filter(Boolean));
    }
    get parentNode() {
      return this._parent;
    }
    get parentElement() {
      return this._parent?.nodeType === 1 ? this._parent : null;
    }
    get children() {
      return this._childNodes.filter((n) => n.nodeType === 1);
    }
    get nextElementSibling() {
      if (!this._parent) return null;
      const siblings = this._parent.children;
      const idx = siblings.indexOf(this);
      return idx >= 0 && idx + 1 < siblings.length ? siblings[idx + 1] : null;
    }
    get value() {
      return this._value;
    }
    set value(v) {
      this._value = String(v ?? "");
    }
    get textContent() {
      return this._childNodes.map((n) => n.textContent).join("");
    }
    set textContent(v) {
      this._childNodes = [];
      const str = String(v ?? "");
      if (str.length > 0) {
        this._childNodes.push({ nodeType: 3, textContent: str, parentNode: this });
      }
    }
    get innerHTML() {
      return this.textContent;
    }
    set innerHTML(html) {
      this._childNodes = [];
      const stripped = String(html ?? "").replace(/<[^>]+>/g, "");
      if (stripped) {
        this._childNodes.push({ nodeType: 3, textContent: stripped, parentNode: this });
      }
    }
    setAttribute(k, v) {
      this._attrs.set(k, String(v));
      if (k === "class") this.className = String(v);
    }
    getAttribute(k) {
      return this._attrs.get(k) ?? null;
    }
    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === "function") {
        child.parentNode.removeChild(child);
      }
      child._parent = this;
      this._childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this._childNodes.indexOf(child);
      if (idx !== -1) {
        this._childNodes.splice(idx, 1);
        child._parent = null;
      }
      return child;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(event) {
      event.target = event.target ?? this;
      dispatchedEvents.push({ type: event.type, key: event.key, target: this });
      let cur = this;
      while (cur) {
        event.currentTarget = cur;
        for (const fn of cur._listeners.get(event.type) ?? []) {
          fn.call(cur, event);
        }
        if (!event.bubbles || event._stopped) break;
        cur = cur.parentElement;
      }
      return !event.defaultPrevented;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (matchesSelector(child, selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    focus() {
      activeElement = this;
    }
    blur() {
      if (activeElement === this) activeElement = null;
      this.dispatchEvent(new StubFocusEvent("blur", { bubbles: false }));
    }
    click() {
      this.dispatchEvent(new StubMouseEvent("click", { bubbles: true, cancelable: true }));
    }
    scrollIntoView() {}
  }

  class StubHTMLInputElement extends StubElement {
    constructor(ownerDocument) {
      super("input", ownerDocument);
      this._nativeValue = "";
      this._reactTrackedValue = "";
      const self = this;
      this._valueTracker = {
        getValue() {
          return self._reactTrackedValue;
        },
        setValue(val) {
          self._reactTrackedValue = String(val ?? "");
        },
      };
      // Simulate React's own property wrapper that silently updates _valueTracker unless prototype setter is used.
      Object.defineProperty(this, "value", {
        configurable: true,
        get() {
          return self._nativeValue;
        },
        set(val) {
          self._nativeValue = String(val ?? "");
          self._reactTrackedValue = self._nativeValue;
        },
      });
    }
  }
  Object.defineProperty(StubHTMLInputElement.prototype, "value", {
    configurable: true,
    get() {
      return this._nativeValue;
    },
    set(val) {
      this._nativeValue = String(val ?? "");
    },
  });

  class StubHTMLTextAreaElement extends StubElement {
    constructor(ownerDocument) {
      super("textarea", ownerDocument);
    }
  }
  Object.defineProperty(StubHTMLTextAreaElement.prototype, "value", {
    configurable: true,
    get() {
      return this._value;
    },
    set(val) {
      this._value = String(val ?? "");
    },
  });

  const doc = {
    body: null,
    createElement(tag) {
      const lower = tag.toLowerCase();
      if (lower === "input") return new StubHTMLInputElement(doc);
      if (lower === "textarea") return new StubHTMLTextAreaElement(doc);
      return new StubElement(tag, doc);
    },
    querySelectorAll(selector) {
      return this.body.querySelectorAll(selector);
    },
    querySelector(selector) {
      return this.body.querySelector(selector);
    },
  };
  const body = doc.createElement("body");
  doc.body = body;
  doc.documentElement = body;

  const win = {
    Event: StubEvent,
    InputEvent: StubInputEvent,
    KeyboardEvent: StubKeyboardEvent,
    MouseEvent: StubMouseEvent,
    FocusEvent: StubFocusEvent,
    ClipboardEvent: StubClipboardEvent,
    DataTransfer: StubDataTransfer,
    HTMLInputElement: StubHTMLInputElement,
    HTMLTextAreaElement: StubHTMLTextAreaElement,
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
  };

  // Build modal
  const modalWrap = doc.createElement("div");
  modalWrap.className = "ant-modal-wrap";
  modalWrap.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      modalOpen = false;
      modalWrap.style.display = "none";
    }
  });
  const modal = doc.createElement("div");
  modal.className = "ant-modal";
  const modalHeader = doc.createElement("div");
  modalHeader.className = "ant-modal-header";
  const headerB = doc.createElement("b");
  headerB.textContent = "Thông tin ra viện";
  modalHeader.appendChild(headerB);
  const modalBody = doc.createElement("div");
  modalBody.className = "ant-modal-body";
  modal.appendChild(modalHeader);
  modal.appendChild(modalBody);
  modalWrap.appendChild(modal);
  body.appendChild(modalWrap);

  // Add all 11 main text/select fields + DatePicker + collapsible "Thông tin khác" (2 doctor selects)
  function addRow(labelText, controlEl) {
    const row = doc.createElement("div");
    row.className = "field-row";
    const lbl = doc.createElement("div");
    lbl.className = "field-label";
    lbl.textContent = labelText;
    row.appendChild(lbl);
    row.appendChild(controlEl);
    modalBody.appendChild(row);
    return row;
  }

  function makeContentEditable() {
    const el = doc.createElement("div");
    el.setAttribute("contenteditable", "true");
    return el;
  }

  function makeSelect(options, { multiple = false } = {}) {
    const select = doc.createElement("div");
    select.className = multiple ? "ant-select ant-select-multiple" : "ant-select";
    const selector = doc.createElement("div");
    selector.className = "ant-select-selector";
    const searchInput = doc.createElement("input");
    searchInput.className = "ant-select-selection-search-input";
    selector.appendChild(searchInput);
    select.appendChild(selector);

    const listboxId = `list-${Math.random().toString(36).slice(2, 8)}`;
    searchInput.setAttribute("aria-controls", listboxId);

    const dropdown = doc.createElement("div");
    dropdown.className = "ant-select-dropdown ant-select-dropdown-hidden";
    dropdown.style.display = "none";
    const listHolder = doc.createElement("div");
    listHolder.className = "rc-virtual-list";
    listHolder.id = listboxId;
    dropdown.appendChild(listHolder);
    body.appendChild(dropdown);

    const renderOptions = (filterText = "") => {
      listHolder._childNodes = [];
      const q = filterText.trim().toLowerCase();
      for (const optText of options) {
        if (q && !optText.toLowerCase().includes(q)) continue;
        const optEl = doc.createElement("div");
        optEl.className = "ant-select-item-option";
        optEl.setAttribute("title", optText);
        const content = doc.createElement("div");
        content.className = "ant-select-item-option-content";
        content.textContent = optText;
        optEl.appendChild(content);
        optEl.addEventListener("click", () => {
          if (multiple) {
            const tag = doc.createElement("span");
            tag.className = "ant-select-selection-item";
            tag.setAttribute("title", optText);
            const tagContent = doc.createElement("span");
            tagContent.className = "ant-select-selection-item-content";
            tagContent.textContent = optText;
            tag.appendChild(tagContent);
            selector.appendChild(tag);
          } else {
            const existing = selector.querySelector(".ant-select-selection-item");
            if (existing) selector.removeChild(existing);
            const item = doc.createElement("span");
            item.className = "ant-select-selection-item";
            item.textContent = optText;
            selector.appendChild(item);
            dropdown.classList.add("ant-select-dropdown-hidden");
            dropdown.style.display = "none";
            activeSelectDropdown = null;
          }
        });
        listHolder.appendChild(optEl);
      }
    };
    renderOptions();

    selector.addEventListener("mousedown", () => {
      if (activeSelectDropdown && activeSelectDropdown !== dropdown) {
        activeSelectDropdown.classList.add("ant-select-dropdown-hidden");
        activeSelectDropdown.style.display = "none";
      }
      dropdown.classList.remove("ant-select-dropdown-hidden");
      dropdown.style.display = "block";
      activeSelectDropdown = dropdown;
    });
    searchInput.addEventListener("input", () => {
      renderOptions(searchInput.value);
    });
    searchInput.addEventListener("blur", () => {
      dropdown.classList.add("ant-select-dropdown-hidden");
      dropdown.style.display = "none";
    });
    return select;
  }

  addRow("Chẩn đoán ra viện (mô tả chi tiết)", doc.createElement("textarea"));
  addRow("Phương pháp điều trị*", makeContentEditable());
  addRow("Quá trình bệnh lý và diễn biến lâm sàng", makeContentEditable());
  addRow("Tóm tắt kết quả CLS", makeContentEditable());

  const autoWrap = doc.createElement("div");
  autoWrap.className = "ant-select ant-select-auto-complete";
  const autoInput = doc.createElement("textarea");
  autoInput.className = "ant-select-selection-search-input";
  autoWrap.appendChild(autoInput);
  addRow("Lời dặn bác sĩ", autoWrap);

  addRow("Tình trạng người bệnh", makeContentEditable());
  addRow("Hướng điều trị và các chế độ tiếp theo", makeContentEditable());

  // AntD DatePicker ("Thời gian ra viện:")
  const pickerWrap = doc.createElement("div");
  pickerWrap.className = "ant-picker";
  const pickerInputWrap = doc.createElement("div");
  pickerInputWrap.className = "ant-picker-input";
  const dateInput = doc.createElement("input");
  dateInput.setAttribute("placeholder", "DD/MM/YYYY HH:mm:ss");
  if (initialDischargeTime) {
    dateInput.value = initialDischargeTime;
  }
  pickerInputWrap.appendChild(dateInput);
  pickerWrap.appendChild(pickerInputWrap);
  addRow("Thời gian ra viện:", pickerWrap);

  const pickerDropdown = doc.createElement("div");
  pickerDropdown.className = "ant-picker-dropdown ant-picker-dropdown-hidden";
  pickerDropdown.style.display = "none";
  let pickerOkBtn = null;
  let pickerOkClicked = false;
  let committedPickerValue = initialDischargeTime;
  let pendingReactPickerValue = initialDischargeTime;

  if (withDatePickerOkButton) {
    const okLi = doc.createElement("li");
    okLi.className = "ant-picker-ok";
    pickerOkBtn = doc.createElement("button");
    pickerOkBtn.className = "ant-btn ant-btn-primary ant-btn-sm";
    pickerOkBtn.textContent = "OK";
    pickerOkBtn.addEventListener("click", () => {
      pickerOkClicked = true;
      committedPickerValue = pendingReactPickerValue;
      pickerOpen = false;
      pickerDropdown.classList.add("ant-picker-dropdown-hidden");
      pickerDropdown.style.display = "none";
    });
    okLi.appendChild(pickerOkBtn);
    pickerDropdown.appendChild(okLi);
  }
  body.appendChild(pickerDropdown);

  dateInput.addEventListener("mousedown", () => {
    pickerOpen = true;
    pickerDropdown.classList.remove("ant-picker-dropdown-hidden");
    pickerDropdown.style.display = "block";
  });
  dateInput.addEventListener("input", () => {
    // React only honors input if _valueTracker differs from native value!
    if (dateInput._valueTracker.getValue() !== dateInput.value) {
      pendingReactPickerValue = dateInput.value;
      dateInput._valueTracker.setValue(dateInput.value);
    }
  });
  dateInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !withDatePickerOkButton) {
      committedPickerValue = pendingReactPickerValue;
    }
  });
  dateInput.addEventListener("blur", () => {
    if (!withDatePickerOkButton && pendingReactPickerValue) {
      committedPickerValue = pendingReactPickerValue;
    }
    pickerOpen = false;
    pickerDropdown.classList.add("ant-picker-dropdown-hidden");
    pickerDropdown.style.display = "none";
  });

  addRow(
    "Tình trạng ra viện*",
    makeSelect(["Ra viện", "Chuyển tuyến/Chuyển cơ sở KBCB theo yêu cầu chuyên môn"])
  );
  addRow("Kết quả điều trị*", makeSelect(["Đỡ", "Khỏi"]));
  addRow(
    "Phòng hẹn khám",
    makeSelect(["B015.LS27.1 - PHÒNG KHÁM CỘT SỐNG"], { multiple: true })
  );
  addRow("Loại hẹn khám", makeSelect(["Hẹn tái khám"]));

  // Collapsible "Thông tin khác"
  const collapseItem = doc.createElement("div");
  collapseItem.className = "ant-collapse-item";
  const collapseHeader = doc.createElement("div");
  collapseHeader.className = "ant-collapse-header";
  collapseHeader.setAttribute("aria-expanded", "false");
  collapseHeader.textContent = "Thông tin khác";
  const collapseContent = doc.createElement("div");
  collapseContent.className = "ant-collapse-content ant-collapse-content-inactive";
  collapseContent.style.display = "none";
  collapseHeader.addEventListener("click", () => {
    collapseHeader.setAttribute("aria-expanded", "true");
    collapseItem.classList.add("ant-collapse-item-active");
    collapseContent.classList.remove("ant-collapse-content-inactive");
    collapseContent.style.display = "block";
  });

  const deptRow = doc.createElement("div");
  const deptLbl = doc.createElement("div");
  deptLbl.textContent = "Tên trưởng khoa*";
  deptRow.appendChild(deptLbl);
  deptRow.appendChild(
    makeSelect(["VD01207 - Vũ Văn Cường", "VD01111 - Nguyễn Văn A", "VD01772 - Vũ Văn Cường (B)"])
  );
  collapseContent.appendChild(deptRow);

  const dirRow = doc.createElement("div");
  const dirLbl = doc.createElement("div");
  dirLbl.textContent = "Thủ trưởng đơn vị*";
  dirRow.appendChild(dirLbl);
  dirRow.appendChild(makeSelect(["VD01207 - Vũ Văn Cường", "VD02222 - Trần Thị B"]));
  collapseContent.appendChild(dirRow);

  collapseItem.appendChild(collapseHeader);
  collapseItem.appendChild(collapseContent);
  modalBody.appendChild(collapseItem);

  return {
    doc,
    win,
    modalWrap,
    modalBody,
    dateInput,
    pickerDropdown,
    getState: () => ({
      modalOpen,
      pickerOpen,
      pickerOkClicked,
      committedPickerValue,
      escapeEvents: dispatchedEvents.filter((e) => e.key === "Escape" || e.type === "escape"),
      enterEvents: dispatchedEvents.filter((e) => e.key === "Enter"),
    }),
  };
}

describe("v5 Phase 02: Discharge Time (11:00:00) & Combined Cover Sheet (P478) + Mục B (P116) Signing", () => {
  it("1. formats Vietnam (+07:00) discharge date-time as DD/MM/YYYY 11:00:00 across midnight boundaries and includes 14 fields", () => {
    // 2026-12-02T16:59:59.000Z === 2026-12-02 23:59:59 +07:00
    const beforeMidnight = Date.UTC(2026, 11, 2, 16, 59, 59);
    assert.equal(buildTodayDischargeDateTimeText(beforeMidnight), "02/12/2026 11:00:00");

    // 2026-12-02T17:00:00.000Z === 2026-12-03 00:00:00 +07:00
    const atMidnightVn = Date.UTC(2026, 11, 2, 17, 0, 0);
    assert.equal(buildTodayDischargeDateTimeText(atMidnightVn), "03/12/2026 11:00:00");

    // 2026-12-02T17:30:00.000Z === 2026-12-03 00:30:00 +07:00
    const afterMidnightVn = Date.parse("2026-12-02T17:30:00.000Z");
    assert.equal(buildTodayDischargeDateTimeText(afterMidnightVn), "03/12/2026 11:00:00");
    assert.equal(buildTodayDischargeDateTimeText(new Date(afterMidnightVn)), "03/12/2026 11:00:00");

    assert.equal(DISCHARGE_FIELD_SPECS.length, 14);
    const timeSpec = DISCHARGE_FIELD_SPECS.find(
      (s) => s.key === DISCHARGE_FIELD_KEYS.THOI_GIAN_RA_VIEN
    );
    assert.deepEqual(timeSpec, {
      index: 14,
      key: "thoiGianRaVien",
      label: "Thời gian ra viện:",
      controlType: "dateTime",
      section: null,
      isBold: false,
    });

    const surgeryData = {
      chanDoan: "Thoát vị đĩa đệm L4-L5",
      tenDichVu: "[VD2] Lấy nhân thoát vị đĩa đệm cột sống thắt lưng",
    };

    const raVien = buildDischargePayload(surgeryData, {
      dischargeMode: DISCHARGE_MODES.RA_VIEN,
      templateCase: TEMPLATE_CASES.LUNG,
      nowMs: afterMidnightVn,
    });
    assert.equal(raVien.ok, true);
    assert.equal(raVien.fields.length, 14);
    assert.equal(
      raVien.fields.find((f) => f.key === "thoiGianRaVien")?.value,
      "03/12/2026 11:00:00"
    );

    const chuyenTuyen = buildDischargePayload(surgeryData, {
      dischargeMode: DISCHARGE_MODES.CHUYEN_TUYEN,
      templateCase: TEMPLATE_CASES.CO,
      nowMs: beforeMidnight,
    });
    assert.equal(chuyenTuyen.ok, true);
    assert.equal(chuyenTuyen.fields.length, 14);
    assert.equal(
      chuyenTuyen.fields.find((f) => f.key === "thoiGianRaVien")?.value,
      "02/12/2026 11:00:00"
    );

    const missingDiag = buildDischargePayload({ chanDoan: "   " }, { nowMs: afterMidnightVn });
    assert.equal(missingDiag.ok, false);
    assert.equal(missingDiag.code, "MISSING_DIAGNOSIS");
    assert.deepEqual(missingDiag.fields, []);
  });

  it("2. resolves split departmentHead vs hospitalDirector in Discharge and KCV (2202) catalog lookup", () => {
    const splitSettings = {
      departmentHeadCode: "VD01111",
      departmentHeadName: "Nguyễn Văn A",
      hospitalDirectorCode: "VD02222",
      hospitalDirectorName: "Trần Thị B",
    };

    const resolvedDoctor = resolveDoctorConfig(splitSettings);
    assert.equal(resolvedDoctor.departmentHead.display, "VD01111 - Nguyễn Văn A");
    assert.equal(resolvedDoctor.hospitalDirector.display, "VD02222 - Trần Thị B");
    assert.equal(resolvedDoctor.code, "VD01111");

    const payload = buildDischargePayload(
      { chanDoan: "Hẹp ống sống cổ", tenDichVu: "Giải ép tủy cổ" },
      { settings: splitSettings }
    );
    assert.equal(payload.ok, true);
    const headField = payload.fields.find((f) => f.key === DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA);
    const dirField = payload.fields.find((f) => f.key === DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI);
    assert.equal(headField.value, "VD01111 - Nguyễn Văn A");
    assert.equal(headField.matchCode, "VD01111");
    assert.equal(dirField.value, "VD02222 - Trần Thị B");
    assert.equal(dirField.matchCode, "VD02222");

    // Legacy single doctorCode fallback
    const legacyPayload = buildDischargePayload(
      { chanDoan: "Xẹp đốt sống", tenDichVu: "Tạo hình đốt sống" },
      { settings: { doctorCode: "VD09999", doctorName: "Lê Văn C" } }
    );
    assert.equal(
      legacyPayload.fields.find((f) => f.key === "tenTruongKhoa")?.value,
      "VD09999 - Lê Văn C"
    );
    assert.equal(
      legacyPayload.fields.find((f) => f.key === "thuTruongDonVi")?.value,
      "VD09999 - Lê Văn C"
    );

    const kcvCatalog = {
      code: 0,
      data: [
        { id: 1001, ma: "VD01111", ten: "Nguyễn Văn A" },
        { id: 2002, ma: "VD02222", ten: "Trần Thị B" },
      ],
    };

    const kcvRes = resolveReferralSignerFromCatalog(kcvCatalog, splitSettings);
    assert.equal(kcvRes.ok, true);
    assert.deepEqual(kcvRes.signer, {
      id: 2002,
      ma: "VD02222",
      ten: "Trần Thị B",
      display: "VD02222 - Trần Thị B",
    });

    // Missing KCV permission returns clear error naming hospitalDirectorCode
    const missingKcv = resolveReferralSignerFromCatalog(
      { code: 0, data: [{ id: 1001, ma: "VD01111", ten: "Nguyễn Văn A" }] },
      splitSettings
    );
    assert.equal(missingKcv.ok, false);
    assert.equal(missingKcv.code, "SIGNER_MISSING_KCV_PERMISSION");
    assert.match(missingKcv.message, /VD02222/);
  });

  it("3. locates, inspects occupancy, and writes AntD v4 DatePicker (11:00:00) with OK click and zero Escape events", async () => {
    const harness = createDischargeDomHarness({ withDatePickerOkButton: true });
    const timeSpec = DISCHARGE_FIELD_SPECS.find((s) => s.key === "thoiGianRaVien");

    const located = locateFieldControl(harness.modalBody, timeSpec);
    assert.equal(located, harness.dateInput);
    assert.deepEqual(readControlOccupancy(located, "dateTime"), { isEmpty: true, text: "" });

    const writeRes = await writeDateTimePickerField(
      located,
      { key: "thoiGianRaVien", label: "Thời gian ra viện:", value: "02/12/2026 11:00:00" },
      { doc: harness.doc, win: harness.win, sleep: async () => {}, pollIntervalMs: 1 }
    );
    assert.equal(writeRes.status, "filled");
    assert.equal(writeRes.verification, "verified");

    const stateAfterWrite = harness.getState();
    assert.equal(stateAfterWrite.pickerOkClicked, true);
    assert.equal(stateAfterWrite.committedPickerValue, "02/12/2026 11:00:00");
    assert.equal(stateAfterWrite.modalOpen, true);
    assert.equal(stateAfterWrite.escapeEvents.length, 0);
    assert.equal(stateAfterWrite.enterEvents.length >= 3, true);

    // DatePicker without OK button commits via Enter + blur
    const noOkHarness = createDischargeDomHarness({
      withDatePickerOkButton: false,
      initialDischargeTime: "01/12/2026 09:00:00",
    });
    const occBefore = await inspectDischargeModalOccupancy({
      doc: noOkHarness.doc,
      win: noOkHarness.win,
      sleep: async () => {},
      pollIntervalMs: 1,
    });
    assert.equal(occBefore.ok, true);
    assert.equal(occBefore.fieldStates.thoiGianRaVien.isEmpty, false);
    assert.equal(occBefore.fieldStates.thoiGianRaVien.text, "01/12/2026 09:00:00");

    // FILL_EMPTY_ONLY skips occupied thoiGianRaVien
    const skipRun = await autofillDischargeModal({
      surgeryData: { chanDoan: "Chấn thương cột sống", tenDichVu: "Cố định cột sống" },
      settings: {
        departmentHeadCode: "VD01111",
        departmentHeadName: "Nguyễn Văn A",
        hospitalDirectorCode: "VD02222",
        hospitalDirectorName: "Trần Thị B",
      },
      mode: AUTOFILL_MODES.FILL_EMPTY_ONLY,
      nowMs: Date.parse("2026-12-02T17:30:00.000Z"),
      doc: noOkHarness.doc,
      win: noOkHarness.win,
      sleep: async () => {},
      pollIntervalMs: 1,
    });
    assert.equal(skipRun.ok, true);
    assert.equal(
      skipRun.results.find((r) => r.key === "thoiGianRaVien")?.status,
      "skipped"
    );
    assert.equal(noOkHarness.getState().committedPickerValue, "01/12/2026 09:00:00");

    // OVERWRITE_ALL updates all 14 fields including DatePicker and keeps modal open
    const overwriteRun = await autofillDischargeModal({
      surgeryData: { chanDoan: "Chấn thương cột sống", tenDichVu: "Cố định cột sống" },
      settings: {
        departmentHeadCode: "VD01111",
        departmentHeadName: "Nguyễn Văn A",
        hospitalDirectorCode: "VD02222",
        hospitalDirectorName: "Trần Thị B",
      },
      mode: AUTOFILL_MODES.OVERWRITE_ALL,
      nowMs: Date.parse("2026-12-02T17:30:00.000Z"),
      doc: noOkHarness.doc,
      win: noOkHarness.win,
      sleep: async () => {},
      pollIntervalMs: 1,
    });
    assert.equal(overwriteRun.ok, true);
    assert.equal(overwriteRun.filledCount, 14);
    assert.equal(
      overwriteRun.results.find((r) => r.key === "thoiGianRaVien")?.verification,
      "verified"
    );
    assert.equal(noOkHarness.getState().committedPickerValue, "03/12/2026 11:00:00");
    assert.equal(noOkHarness.getState().modalOpen, true);
    assert.equal(noOkHarness.getState().escapeEvents.length, 0);
  });

  it("4. builds Mục B (P116) selection, webOrigin Editor URL, PUT payload, and 74-key flattened duLieu preserving 7 nested objects", () => {
    const decoyAndMucBPhieuIn = {
      code: 0,
      data: [
        {
          id: 369,
          ma: MUC_B_EXCLUDED_FORM_CODE,
          baoCaoId: 349,
          maBaoCao: "EMR_BA005.2",
          kySo: true,
          khongIn: false,
          dsSoPhieu: [
            {
              baoCaoId: 349,
              maBaoCao: "EMR_BA005.2",
              maPhieu: "P126",
              soPhieu: "587722",
              trangThai: 0,
            },
          ],
        },
        {
          id: 367,
          ma: MUC_B_FORM_CODE,
          baoCaoId: MUC_B_REPORT_ID,
          maBaoCao: MUC_B_REPORT_CODE,
          kySo: true,
          dsSoPhieu: [
            {
              baoCaoId: 493,
              maBaoCao: "EMR_BA002.2",
              maPhieu: "P116",
              quyenKyTiepTheoId: 3,
              soCapKy: 3,
              soPhieu: "587722",
              trangThai: 0,
            },
          ],
        },
      ],
    };

    const selected = selectMucBForm(decoyAndMucBPhieuIn);
    assert.ok(selected);
    assert.equal(selected.maPhieu, "P116");
    assert.equal(selected.maBaoCao, "EMR_BA002.2");
    assert.equal(selected.baoCaoId, 493);

    // Rejects P126 when P116 is absent
    assert.equal(
      selectMucBForm({ code: 0, data: [decoyAndMucBPhieuIn.data[0]] }),
      null
    );

    assert.equal(extractMucBSignStatus(selected).signed, false);
    assert.equal(
      extractMucBSignStatus(
        { trangThai: 10, lichSuKyId: 3389224, dsChuKy: [{ chuKySo: 1, tenNguoiKy: "Bùi Hải Nam", nguoiKyId: 4586 }] },
        null
      ).signed,
      true
    );
    assert.equal(
      extractMucBSignStatus(selected, { lichSuKy: { id: 3389224, trangThai: 10 } }).signed,
      true
    );

    // Editor URLs strictly use webOrigin
    assert.equal(
      buildCoverSheetEditorUrl("587722", null, HIS_VDUG_ORIGIN),
      `${HIS_VDUG_ORIGIN}/editor/bao-cao/${COVER_SHEET_REPORT_CODE}/587722?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=${COVER_SHEET_FORM_CODE}&nbDotDieuTriId=587722&baoCaoId=${COVER_SHEET_REPORT_ID}&khongIn=false`
    );
    assert.equal(
      buildMucBEditorUrl("587722", selected, HIS_VDUG_ORIGIN),
      `${HIS_VDUG_ORIGIN}/editor/bao-cao/${MUC_B_REPORT_CODE}/587722?baoCaoId=493&maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P116&nbDotDieuTriId=587722&khongIn=false`
    );

    // Compare against live captured files when available, or synthetic full record
    const capturedGet = parseCaptureResponseJson("20261202_184055_GET_api_his_v1_nb-benh-an-muc-b_587722.txt")?.data;
    const capturedPutReq = parseCaptureRequestJson("20261202_184101_PUT_api_his_v1_nb-benh-an-muc-b_587722.txt");
    const capturedPostReq = parseCaptureRequestJson("20261202_184101_POST_api_his_v1_nv-lich-su-ky_trinh-ky.txt");

    const sourceRecord = capturedGet ?? createSyntheticMucBRecord();
    const putPayload = buildMucBPutPayload({ ...sourceRecord, id: 999999 }, "587722", selected);
    assert.equal("id" in putPayload, false);
    assert.equal(putPayload.baoCaoId, "493");
    assert.equal(putPayload.nbDotDieuTriId, "587722");
    assert.deepEqual(putPayload.duLieu1, { thanhTien: null });
    assert.equal(putPayload.maManHinh, "006");
    assert.equal(putPayload.maViTri, "00601");
    assert.equal(putPayload.chiDinhTuLoaiDichVu, "201");
    assert.equal(putPayload.kySo, "true");
    assert.equal(putPayload.maPhieuKy, "P116");
    assert.equal(putPayload.khongIn, "false");
    if (capturedPutReq) {
      assert.deepEqual(putPayload, capturedPutReq);
    }

    const flattened = flattenMucBDuLieu(sourceRecord);
    const expectedContainers = [
      "cdhaTdcn",
      "congThucMau",
      "giaiPhauBenh",
      "sanKhoa",
      "sinhHoaMau",
      "viSinh",
      "xetNghiemKhac",
    ];
    let totalFlattenedKeys = 0;
    for (const container of expectedContainers) {
      assert.equal(typeof flattened[container], "object");
      assert.notEqual(flattened[container], null);
      for (const childKey of Object.keys(sourceRecord[container])) {
        const flatKey = `${container}_${childKey}`;
        assert.equal(flatKey in flattened, true, `Missing flattened key ${flatKey}`);
        totalFlattenedKeys += 1;
      }
    }
    assert.equal(totalFlattenedKeys, 74);
    assert.equal("cdTuVong" in flattened, false);
    assert.deepEqual(flattened.duLieu1, { thanhTien: null });

    if (capturedPostReq) {
      const capturedFlatKeys = Object.keys(capturedPostReq.duLieu).filter((k) =>
        expectedContainers.some((c) => k.startsWith(`${c}_`))
      );
      assert.equal(capturedFlatKeys.length, 74);
      for (const k of capturedFlatKeys) {
        assert.deepEqual(flattened[k], capturedPostReq.duLieu[k]);
      }
    }

    const trinhKy = buildMucBTrinhKyPayload({
      duLieu: flattened,
      patientId: "587722",
      nguoiKyId: 4586,
    });
    assert.equal(trinhKy.baoCaoId, 493);
    assert.equal(trinhKy.soPhieu, "587722");
    assert.equal(trinhKy.nbDotDieuTriId, "587722");
    assert.equal(trinhKy.khoaChiDinhId, null);
    assert.equal(trinhKy.khoaThucHienId, null);
    assert.equal(trinhKy.chuKySo, 1);
    assert.equal(trinhKy.viTri, 1);
    assert.equal(trinhKy.nguoiKyId, 4586);
    assert.equal(trinhKy.duLieu, trinhKy.duLieu);
  });

  it("5. orchestrates combined P478 + P116 matrix, partial retry, dual-origin routing, empty-200 trinh-ky, and referral signing on his.vdug.org", async () => {
    const futureExpSec = Math.floor(Date.now() / 1000) + 3600;
    const vdugJwt = createFakeJwt({
      nhanVienId: 4586,
      user_name: "VD01263",
      full_name: "Bùi Hải Nam",
      exp: futureExpSec,
    });
    const lanJwt = createFakeJwt({
      nhanVienId: 9999,
      user_name: "VD09999",
      full_name: "LAN User",
      exp: futureExpSec,
    });

    const storage = createTrackedStorage();
    await writeBearerToken(storage, vdugJwt, HIS_VDUG_ORIGIN);
    await writeBearerToken(storage, lanJwt, HIS_API_ORIGIN);

    const makePhieuIn200 = (p478Signed) => ({
      code: 0,
      data: [
        {
          id: 1424,
          ma: COVER_SHEET_FORM_CODE,
          baoCaoId: COVER_SHEET_REPORT_ID,
          maBaoCao: COVER_SHEET_REPORT_CODE,
          kySo: true,
          khongIn: false,
          apiBaoCao: COVER_SHEET_API_PATH,
          dsSoPhieu: [
            p478Signed
              ? {
                  baoCaoId: COVER_SHEET_REPORT_ID,
                  maBaoCao: COVER_SHEET_REPORT_CODE,
                  maPhieu: COVER_SHEET_FORM_CODE,
                  soPhieu: "587722",
                  trangThai: 10,
                  lichSuKyId: 3235452,
                  dsChuKy: [{ chuKySo: 1, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam", trangThai: 10 }],
                }
              : {
                  baoCaoId: COVER_SHEET_REPORT_ID,
                  maBaoCao: COVER_SHEET_REPORT_CODE,
                  maPhieu: COVER_SHEET_FORM_CODE,
                  soPhieu: "587722",
                  trangThai: 0,
                },
          ],
        },
      ],
    });

    const makePhieuIn201 = (mucBSigned) => ({
      code: 0,
      data: [
        {
          id: 369,
          ma: MUC_B_EXCLUDED_FORM_CODE,
          baoCaoId: 349,
          maBaoCao: "EMR_BA005.2",
          dsSoPhieu: [{ baoCaoId: 349, maBaoCao: "EMR_BA005.2", maPhieu: "P126", trangThai: 0 }],
        },
        {
          id: 367,
          ma: MUC_B_FORM_CODE,
          baoCaoId: MUC_B_REPORT_ID,
          maBaoCao: MUC_B_REPORT_CODE,
          kySo: true,
          khongIn: false,
          apiBaoCao: MUC_B_API_PATH,
          dsSoPhieu: [
            mucBSigned
              ? {
                  baoCaoId: MUC_B_REPORT_ID,
                  maBaoCao: MUC_B_REPORT_CODE,
                  maPhieu: MUC_B_FORM_CODE,
                  soPhieu: "587722",
                  trangThai: 10,
                  lichSuKyId: 3389224,
                  dsChuKy: [{ chuKySo: 1, nguoiKyId: 4586, tenNguoiKy: "Bùi Hải Nam", trangThai: 10 }],
                }
              : {
                  baoCaoId: MUC_B_REPORT_ID,
                  maBaoCao: MUC_B_REPORT_CODE,
                  maPhieu: MUC_B_FORM_CODE,
                  soPhieu: "587722",
                  trangThai: 0,
                },
          ],
        },
      ],
    });

    function createMatrixMock({ p478Signed, mucBSigned, failMucBPut = false }) {
      const calls = [];
      let state = { p478Signed, mucBSigned };
      const fetchImpl = async (url, init = {}) => {
        const method = init.method || "GET";
        const body = init.body ? JSON.parse(init.body) : null;
        calls.push({ url, method, headers: init.headers || {}, body });

        if (url.includes(`/phieu-in/`) && url.includes(PHIEU_IN_QUERY)) {
          return new Response(JSON.stringify(makePhieuIn200(state.p478Signed)), { status: 200 });
        }
        if (url.includes(`/phieu-in/`) && url.includes(MUC_B_PHIEU_IN_QUERY)) {
          return new Response(JSON.stringify(makePhieuIn201(state.mucBSigned)), { status: 200 });
        }
        if (url.includes(`/${COVER_SHEET_API_PATH}/`) && method === "GET") {
          return new Response(
            JSON.stringify({
              code: 0,
              data: { id: 587722, cdVaoDieuTriId: 13611, cdTruocPhauThuatId: null, cdSauPhauThuatId: null, lichSuKy: null },
            }),
            { status: 200 }
          );
        }
        if (url.includes(`/${COVER_SHEET_API_PATH}/`) && method === "PUT") {
          return new Response(
            JSON.stringify({ code: 0, data: { ...body, id: 587722, cdVaoDieuTriId: 13611 } }),
            { status: 200 }
          );
        }
        if (url.includes(`/${MUC_B_API_PATH}/`) && method === "GET") {
          return new Response(
            JSON.stringify({ code: 0, data: createSyntheticMucBRecord() }),
            { status: 200 }
          );
        }
        if (url.includes(`/${MUC_B_API_PATH}/`) && method === "PUT") {
          if (failMucBPut) {
            return new Response(JSON.stringify({ message: "Lỗi lưu Mục B" }), { status: 500 });
          }
          return new Response(
            JSON.stringify({ code: 0, data: { ...createSyntheticMucBRecord(), id: 587722 } }),
            { status: 200 }
          );
        }
        if (url.includes("/nv-lich-su-ky/trinh-ky") && method === "POST") {
          if (body.baoCaoId === COVER_SHEET_REPORT_ID) {
            state.p478Signed = true;
          } else if (body.baoCaoId === MUC_B_REPORT_ID) {
            state.mucBSigned = true;
          }
          // Empty 200 OK body matching live HIS capture
          return new Response("", { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      };
      return { calls, fetchImpl, state };
    }

    // Case A: Both unsigned -> signs P478 then P116 sequentially on https://his.vdug.org
    const mockA = createMatrixMock({ p478Signed: false, mucBSigned: false });
    const statusBefore = await getCoverSheetStatus("587722", {
      fetchImpl: mockA.fetchImpl,
      storage,
      apiOrigin: HIS_VDUG_ORIGIN,
      webOrigin: HIS_VDUG_ORIGIN,
    });
    assert.equal(statusBefore.ok, true);
    assert.equal(statusBefore.data.signed, false);
    assert.equal(statusBefore.data.mucB.exists, true);
    assert.equal(statusBefore.data.mucB.signed, false);
    assert.equal(statusBefore.data.allSigned, false);
    assert.ok(statusBefore.data.editorUrl.startsWith(HIS_VDUG_ORIGIN));
    assert.ok(statusBefore.data.mucB.editorUrl.startsWith(HIS_VDUG_ORIGIN));

    const resA = await assignCoverSheetSigner("587722", {
      fetchImpl: mockA.fetchImpl,
      storage,
      apiOrigin: HIS_VDUG_ORIGIN,
      webOrigin: HIS_VDUG_ORIGIN,
    });
    assert.equal(resA.ok, true);
    assert.equal(resA.status, "assigned");
    assert.equal(resA.verified, true);
    assert.equal(resA.data.coverSheet.status, "assigned");
    assert.equal(resA.data.mucB.status, "assigned");
    assert.equal(resA.data.allSigned, true);
    const writesA = mockA.calls.filter((c) => c.method === "PUT" || c.method === "POST");
    assert.equal(writesA.length, 4);
    assert.ok(writesA.every((c) => c.url.startsWith(`${HIS_VDUG_ORIGIN}/api/`)));
    assert.ok(writesA.every((c) => c.headers.uri.startsWith(HIS_VDUG_ORIGIN)));

    // Case B: P478 signed / P116 unsigned -> signs ONLY P116
    const mockB = createMatrixMock({ p478Signed: true, mucBSigned: false });
    const resB = await assignCoverSheetSigner("587722", {
      fetchImpl: mockB.fetchImpl,
      storage,
      apiOrigin: HIS_VDUG_ORIGIN,
      webOrigin: HIS_VDUG_ORIGIN,
    });
    assert.equal(resB.ok, true);
    assert.equal(resB.status, "assigned");
    assert.equal(resB.data.coverSheet.status, "already_signed");
    assert.equal(resB.data.mucB.status, "assigned");
    const writesB = mockB.calls.filter((c) => c.method === "PUT" || c.method === "POST");
    assert.equal(writesB.length, 2);
    assert.ok(writesB.every((c) => c.url.includes(MUC_B_API_PATH) || c.body?.baoCaoId === 493));

    // Case C: Both signed -> zero writes
    const mockC = createMatrixMock({ p478Signed: true, mucBSigned: true });
    const resC = await assignCoverSheetSigner("587722", {
      fetchImpl: mockC.fetchImpl,
      storage,
      apiOrigin: HIS_VDUG_ORIGIN,
      webOrigin: HIS_VDUG_ORIGIN,
    });
    assert.equal(resC.ok, true);
    assert.equal(resC.status, "already_signed");
    assert.equal(resC.data.allSigned, true);
    assert.equal(mockC.calls.filter((c) => c.method !== "GET").length, 0);

    // Case D: P478 succeeds, Mục B PUT returns 500 -> partial error, then retry succeeds idempotently
    const mockD = createMatrixMock({ p478Signed: false, mucBSigned: false, failMucBPut: true });
    const resDFail = await assignCoverSheetSigner("587722", {
      fetchImpl: mockD.fetchImpl,
      storage,
      apiOrigin: HIS_VDUG_ORIGIN,
      webOrigin: HIS_VDUG_ORIGIN,
    });
    assert.equal(resDFail.ok, false);
    assert.equal(resDFail.partial, true);
    assert.equal(resDFail.data.coverSheet.status, "assigned");
    assert.equal(resDFail.data.mucB.ok, false);

    // Retry with Mục B succeeding: P478 is now signed in state, so only P116 is written
    const mockDRetry = createMatrixMock({
      p478Signed: mockD.state.p478Signed,
      mucBSigned: mockD.state.mucBSigned,
      failMucBPut: false,
    });
    const resDRetry = await assignCoverSheetSigner("587722", {
      fetchImpl: mockDRetry.fetchImpl,
      storage,
      apiOrigin: HIS_VDUG_ORIGIN,
      webOrigin: HIS_VDUG_ORIGIN,
    });
    assert.equal(resDRetry.ok, true);
    assert.equal(resDRetry.status, "assigned");
    assert.equal(resDRetry.data.coverSheet.status, "already_signed");
    assert.equal(resDRetry.data.mucB.status, "assigned");
    assert.equal(
      mockDRetry.calls.filter((c) => c.method === "PUT" || c.method === "POST").length,
      2
    );

    // Dual-origin referral routing + hospitalDirectorCode via message handler
    const referralCalls = [];
    const referralFetch = async (url, init = {}) => {
      const method = init.method || "GET";
      referralCalls.push({ url, method, headers: init.headers || {} });

      if (url.includes("/dm-nhan-vien-quyen-ky/nhan-vien")) {
        return new Response(
          JSON.stringify({ code: 0, data: [{ id: 2002, ma: "VD02222", ten: "Trần Thị B" }] }),
          { status: 200 }
        );
      }
      if (url.includes("/nb-dot-dieu-tri/noi-tru/")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: { id: 587722, diaChi: "Hà Nội", thoiGianVaoVien: "2026-11-25 10:00:00" },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/nb-chuyen-vien?nbDotDieuTriId=")) {
        return new Response(JSON.stringify({ code: 0, data: [] }), { status: 200 });
      }
      if (url.includes("/nb-dot-dieu-tri/phieu-in/")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [
              {
                ma: REFERRAL_FORM_CODE,
                baoCaoId: REFERRAL_REPORT_ID,
                maBaoCao: REFERRAL_REPORT_CODE,
                dsSoPhieu: [],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/nb-dot-dieu-tri/tong-ket-ra-vien/")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              vienChuyenDenId: 88,
              vienChuyenDen: { ten: "BV Bạch Mai" },
              dsCdChinhId: [13611],
              thoiGianRaVien: "2026-12-02 11:00:00",
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/his/v1/nb-chuyen-vien") && method === "POST") {
        return new Response(
          JSON.stringify({
            code: 0,
            data: { id: 77701, soPhieu: "25001/2026/GCT", vienChuyenDen: { ten: "BV Bạch Mai" } },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/nb-chuyen-vien/phieu-chuyen-vien/77701")) {
        return new Response(
          JSON.stringify({ code: 0, data: { id: 99001, file: { pdf: "gct.pdf" } } }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/his/v1/nv-lich-su-ky/trinh-ky") && method === "POST") {
        return new Response("", { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const handler = createMessageHandler({
      fetchImpl: referralFetch,
      storage,
      runtimeId: "ext-v5-test",
    });

    const referralRes = await new Promise((resolve) => {
      handler(
        {
          type: MESSAGE_TYPES.CREATE_AND_SIGN_REFERRAL,
          nbDotDieuTriId: "587722",
          surgeryData: { chanDoan: "Chấn thương cột sống cổ" },
          settings: {
            templateCase: "co",
            departmentHeadCode: "VD01111",
            departmentHeadName: "Nguyễn Văn A",
            hospitalDirectorCode: "VD02222",
            hospitalDirectorName: "Trần Thị B",
          },
        },
        {
          id: "ext-v5-test",
          origin: HIS_VDUG_ORIGIN,
          tab: { url: `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722` },
        },
        resolve
      );
    });

    assert.equal(referralRes.ok, true);
    assert.equal(referralRes.status, "created_and_signed");
    assert.equal(referralRes.data.assignedSigner.ma, "VD02222");
    assert.ok(referralCalls.length >= 7);
    assert.ok(referralCalls.every((c) => c.url.startsWith(`${HIS_VDUG_ORIGIN}/api/his/v1/`)));
    const writeReferralCalls = referralCalls.filter((c) => c.method === "POST");
    assert.equal(writeReferralCalls.length, 2);
    assert.ok(
      writeReferralCalls.every(
        (c) =>
          c.headers.uri ===
          `${HIS_VDUG_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/587722`
      )
    );

    // Per-origin 401 token eviction only removes the failing origin's token
    const unauthRes = await getCoverSheetStatus("587722", {
      fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
      storage,
      apiOrigin: HIS_VDUG_ORIGIN,
      webOrigin: HIS_VDUG_ORIGIN,
    });
    assert.equal(unauthRes.ok, false);
    assert.equal(unauthRes.code, "UNAUTHORIZED");
    assert.equal(await readBearerToken(storage, HIS_VDUG_ORIGIN), null);
    assert.equal(await readBearerToken(storage, HIS_API_ORIGIN), lanJwt);
  });
});
