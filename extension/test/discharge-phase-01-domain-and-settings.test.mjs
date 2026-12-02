import "./setup.mjs";
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_DISCHARGE_SETTINGS,
  DEFAULT_DOCTOR,
  HIS_API_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  STAFF_DIRECTORY_QUERY,
  STORAGE_KEYS,
  TEMPLATE_CASES,
} from "../src/shared/constants.js";
import {
  buildClinicalCourseText,
  buildDischargePayload,
  DISCHARGE_ADVICE_TEXT,
  DISCHARGE_FIELD_KEYS,
  DISCHARGE_FIELD_SPECS,
  DISCHARGE_STATUS_TEXT,
  escapeHtml,
  FOLLOWUP_ROOM_SEARCH_TEXT,
  FOLLOWUP_ROOM_TEXT,
  FOLLOWUP_TYPE_TEXT,
  formatDoctorDisplay,
  normalizeDiagnosis,
  PATIENT_CONDITION_TEXT,
  TREATMENT_RESULT_TEXT,
  wrapBoldHtml,
} from "../src/shared/discharge-domain.js";
import {
  isExtensionContextValid,
  loadDischargeSettings,
  observeDischargeSettings,
  sanitizeDischargeSettings,
  saveDischargeSettings,
  updateDischargeSettings,
} from "../src/shared/discharge-settings.js";
import { normalizeStaffDirectory } from "../src/shared/his-parser.js";
import {
  createMessageHandler,
  fetchStaffDirectory,
} from "../src/background/his-api-service.js";

function createTrackedLocalStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  const listeners = new Set();

  const storageOnChanged = {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    hasListener(fn) {
      return listeners.has(fn);
    },
    emit(changes, areaName) {
      for (const fn of listeners) {
        fn(changes, areaName);
      }
    },
  };

  const storage = {
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(store.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (store.has(k)) {
          out[k] = store.get(k);
        }
      }
      return out;
    },
    async set(items) {
      const changes = {};
      for (const [k, v] of Object.entries(items ?? {})) {
        const oldValue = store.has(k) ? store.get(k) : undefined;
        store.set(k, v);
        changes[k] = { oldValue, newValue: v };
      }
      if (Object.keys(changes).length > 0) {
        storageOnChanged.emit(changes, "local");
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const changes = {};
      for (const k of list) {
        if (store.has(k)) {
          changes[k] = { oldValue: store.get(k), newValue: undefined };
          store.delete(k);
        }
      }
      if (Object.keys(changes).length > 0) {
        storageOnChanged.emit(changes, "local");
      }
    },
  };

  return { storage, storageOnChanged, store };
}

function createTrackedSessionStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  let removeCalls = 0;

  return {
    get removeCalls() {
      return removeCalls;
    },
    async get(keys) {
      if (keys == null) {
        return Object.fromEntries(data.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (data.has(k)) {
          out[k] = data.get(k);
        }
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items ?? {})) {
        data.set(k, v);
      }
    },
    async remove(keys) {
      removeCalls += 1;
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        data.delete(k);
      }
    },
  };
}

describe("Discharge Phase 01: Domain Normalization, Templates & 13-Field Spec", () => {
  it("normalizes newlines and repeated/non-breaking spaces in chanDoan and escapes HTML safely", () => {
    assert.equal(
      normalizeDiagnosis("  Xẹp đốt sống\r\n  T11,\tT7,\u00a0T8  /   loãng xương \n "),
      "Xẹp đốt sống T11, T7, T8 / loãng xương"
    );
    assert.equal(normalizeDiagnosis("   \n\t  "), "");
    assert.equal(normalizeDiagnosis(null), "");
    assert.equal(normalizeDiagnosis(123), "");

    assert.equal(
      escapeHtml(`<script>alert("xss")</script> & 'quote'`),
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;quote&#39;"
    );
    assert.equal(
      wrapBoldHtml(`Chẩn đoán <A> & "B"`),
      `<b>Chẩn đoán &lt;A&gt; &amp; &quot;B&quot;</b>`
    );
  });

  it("generates exact Lưng and Cổ clinical course text and builds all 13 target fields", () => {
    const surgery = {
      chanDoan: "Trượt   đốt sống\nL5S1 <nặng> & hẹp ống sống",
      tenDichVu: "[VD2.T] Cố định cột sống (TLIF)",
    };

    const lungCourse = buildClinicalCourseText(surgery.chanDoan, TEMPLATE_CASES.LUNG);
    assert.equal(
      lungCourse,
      "bệnh nhân vào viện vì đau cột sống thắt lưng nhiều được chẩn đoán: Trượt đốt sống L5S1 <nặng> & hẹp ống sống, đã phẫu thuật. sau mổ bệnh nhân tỉnh, huyết động ổn, tim đều, phổi rõ, bụng mềm, vết mổ khô, đỡ đau lưng"
    );

    const coCourse = buildClinicalCourseText(surgery.chanDoan, TEMPLATE_CASES.CO);
    assert.equal(
      coCourse,
      "bệnh nhân vào viện vì đau cột sống cổ nhiều được chẩn đoán: Trượt đốt sống L5S1 <nặng> & hẹp ống sống, đã phẫu thuật. sau mổ bệnh nhân tỉnh, huyết động ổn, tim đều, phổi rõ, bụng mềm, vết mổ khô, đỡ đau cổ"
    );

    const payload = buildDischargePayload(surgery, {
      templateCase: TEMPLATE_CASES.CO,
      doctorCode: "VD01207",
      doctorName: "Vũ Văn Cường",
    });

    assert.equal(payload.ok, true);
    assert.equal(payload.templateCase, "co");
    assert.equal(payload.normalizedDiagnosis, "Trượt đốt sống L5S1 <nặng> & hẹp ống sống");
    assert.deepEqual(payload.doctor, {
      code: "VD01207",
      name: "Vũ Văn Cường",
      display: "VD01207 - Vũ Văn Cường",
      departmentHead: {
        code: "VD01207",
        name: "Vũ Văn Cường",
        display: "VD01207 - Vũ Văn Cường",
      },
      hospitalDirector: {
        code: "VD01207",
        name: "Vũ Văn Cường",
        display: "VD01207 - Vũ Văn Cường",
      },
    });
    assert.equal(payload.fields.length, 14);
    assert.equal(DISCHARGE_FIELD_SPECS.length, 14);

    const byKey = Object.fromEntries(payload.fields.map((f) => [f.key, f]));
    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.CHANDOAN_RA_VIEN_MO_TA].value,
      "Trượt đốt sống L5S1 <nặng> & hẹp ống sống"
    );
    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.PHUONG_PHAP_DIEU_TRI].value,
      "Cố định cột sống (TLIF)"
    );

    // Bold HTML fields must escape dynamic chanDoan characters and wrap in <b>...</b>
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY].isBold, true);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY].value, coCourse);
    assert.ok(
      byKey[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY].html.includes("&lt;nặng&gt; &amp; hẹp ống sống")
    );
    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY].html.includes("<nặng>"),
      false
    );
    assert.ok(byKey[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY].html.startsWith("<b>"));
    assert.ok(byKey[DISCHARGE_FIELD_KEYS.QUA_TRINH_BENH_LY].html.endsWith("</b>"));

    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.TOM_TAT_KET_QUA_CLS].value,
      "Trượt đốt sống L5S1 <nặng> & hẹp ống sống"
    );
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.LOI_DAN_BAC_SI].value, DISCHARGE_ADVICE_TEXT);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.TINH_TRANG_NGUOI_BENH].value, PATIENT_CONDITION_TEXT);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI].isBold, true);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI].value, DISCHARGE_ADVICE_TEXT);
    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.HUONG_DIEU_TRI].html,
      `<b>${DISCHARGE_ADVICE_TEXT}</b>`
    );
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.TINH_TRANG_RA_VIEN].value, DISCHARGE_STATUS_TEXT);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.KET_QUA_DIEU_TRI].value, TREATMENT_RESULT_TEXT);
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM].value, FOLLOWUP_ROOM_TEXT);
    assert.equal(
      byKey[DISCHARGE_FIELD_KEYS.PHONG_HEN_KHAM].searchQuery,
      FOLLOWUP_ROOM_SEARCH_TEXT
    );
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.LOAI_HEN_KHAM].value, FOLLOWUP_TYPE_TEXT);

    assert.equal(byKey[DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA].value, "VD01207 - Vũ Văn Cường");
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA].matchCode, "VD01207");
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.TEN_TRUONG_KHOA].section, "Thông tin khác");
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI].value, "VD01207 - Vũ Văn Cường");
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI].matchCode, "VD01207");
    assert.equal(byKey[DISCHARGE_FIELD_KEYS.THU_TRUONG_DON_VI].section, "Thông tin khác");
  });

  it("enforces strict all-or-nothing guard when chanDoan is null or whitespace-only even with tenDichVu present", () => {
    for (const badDiagnosis of [null, undefined, "", "   \r\n\t  "]) {
      const result = buildDischargePayload({
        chanDoan: badDiagnosis,
        tenDichVu: "[VD2.T] Phẫu thuật cột sống",
      });
      assert.equal(result.ok, false);
      assert.equal(result.code, "MISSING_DIAGNOSIS");
      assert.ok(result.message.length > 0);
      assert.deepEqual(result.fields, []);
    }
    assert.throws(() => buildClinicalCourseText("  \n "), /without a non-empty diagnosis/i);
  });

  it("formats doctor display cleanly when only code or both code and name exist", () => {
    assert.equal(formatDoctorDisplay("VD01207", "Vũ Văn Cường"), "VD01207 - Vũ Văn Cường");
    assert.equal(formatDoctorDisplay("BM075", ""), "BM075");
    assert.equal(formatDoctorDisplay("", "Vũ Văn Cường"), "Vũ Văn Cường");
  });
});

describe("Discharge Phase 01: Persistent Settings Schema & Context Safety", () => {
  beforeEach(async () => {
    await globalThis.chrome.storage.local.clear();
  });

  it("sanitizes empty, unexpected, or corrupted storage values back to valid defaults", async () => {
    assert.deepEqual(DEFAULT_DISCHARGE_SETTINGS, {
      templateCase: "lung",
      dischargeMode: "ra_vien",
      departmentHeadCode: DEFAULT_DOCTOR.code,
      departmentHeadName: DEFAULT_DOCTOR.name,
      hospitalDirectorCode: DEFAULT_DOCTOR.code,
      hospitalDirectorName: DEFAULT_DOCTOR.name,
      consultationChairCode: "VD01244",
      consultationChairName: "Đỗ Mạnh Hùng",
      consultationSurgeonCode: "VD01244",
      consultationSurgeonName: "Đỗ Mạnh Hùng",
      consultationSecretaryCode: "",
      consultationSecretaryName: "",
    });

    for (const corrupted of [
      undefined,
      null,
      "bad-string",
      42,
      ["co"],
      { templateCase: "invalid", doctorCode: "   ", doctorName: 999 },
    ]) {
      assert.deepEqual(sanitizeDischargeSettings(corrupted), DEFAULT_DISCHARGE_SETTINGS);
    }

    const { storage } = createTrackedLocalStorage({
      [STORAGE_KEYS.DISCHARGE_SETTINGS]: { templateCase: "nguc", doctorCode: null },
    });
    const loaded = await loadDischargeSettings({
      storage,
      runtime: { id: "ext-1" },
    });
    assert.deepEqual(loaded, DEFAULT_DISCHARGE_SETTINGS);
  });

  it("persists updates to chrome.storage.local and notifies chrome.storage.onChanged listeners only for local area", async () => {
    const { storage, storageOnChanged } = createTrackedLocalStorage();
    const runtime = { id: "ext-1" };
    const observed = [];

    const unsubscribe = observeDischargeSettings(
      (next, prev) => observed.push({ next, prev }),
      { storageOnChanged, runtime }
    );

    // Ignore non-local storage events (e.g. session/sync)
    storageOnChanged.emit(
      { [STORAGE_KEYS.DISCHARGE_SETTINGS]: { newValue: { templateCase: "co" } } },
      "session"
    );
    assert.equal(observed.length, 0);

    const saved1 = await saveDischargeSettings(
      { templateCase: "co", doctorCode: "BM075", doctorName: "Bùi Minh Hoàng" },
      { storage, runtime }
    );
    assert.equal(saved1.ok, true);
    assert.deepEqual(saved1.settings, {
      ...DEFAULT_DISCHARGE_SETTINGS,
      templateCase: "co",
      departmentHeadCode: "BM075",
      departmentHeadName: "Bùi Minh Hoàng",
      hospitalDirectorCode: "BM075",
      hospitalDirectorName: "Bùi Minh Hoàng",
    });

    // Partial update changing departmentHeadCode without departmentHeadName must not retain stale name
    const updated = await updateDischargeSettings(
      { departmentHeadCode: "VD01263" },
      { storage, runtime }
    );
    assert.equal(updated.ok, true);
    assert.deepEqual(updated.settings, {
      ...DEFAULT_DISCHARGE_SETTINGS,
      templateCase: "co",
      departmentHeadCode: "VD01263",
      departmentHeadName: "",
      hospitalDirectorCode: "BM075",
      hospitalDirectorName: "Bùi Minh Hoàng",
    });

    // Switching back to default VD01207 restores default departmentHeadName cleanly
    const restoredDefaultDoc = await updateDischargeSettings(
      { departmentHeadCode: "VD01207" },
      { storage, runtime }
    );
    assert.deepEqual(restoredDefaultDoc.settings, {
      ...DEFAULT_DISCHARGE_SETTINGS,
      templateCase: "co",
      departmentHeadCode: "VD01207",
      departmentHeadName: "Vũ Văn Cường",
      hospitalDirectorCode: "BM075",
      hospitalDirectorName: "Bùi Minh Hoàng",
    });

    assert.equal(observed.length, 3);
    assert.deepEqual(observed[0].prev, DEFAULT_DISCHARGE_SETTINGS);
    assert.deepEqual(observed[0].next, {
      ...DEFAULT_DISCHARGE_SETTINGS,
      templateCase: "co",
      departmentHeadCode: "BM075",
      departmentHeadName: "Bùi Minh Hoàng",
      hospitalDirectorCode: "BM075",
      hospitalDirectorName: "Bùi Minh Hoàng",
    });
    assert.deepEqual(observed[2].next, {
      ...DEFAULT_DISCHARGE_SETTINGS,
      templateCase: "co",
      departmentHeadCode: "VD01207",
      departmentHeadName: "Vũ Văn Cường",
      hospitalDirectorCode: "BM075",
      hospitalDirectorName: "Bùi Minh Hoàng",
    });

    // Removing the key resets observed next value to defaults
    await storage.remove(STORAGE_KEYS.DISCHARGE_SETTINGS);
    assert.equal(observed.length, 4);
    assert.deepEqual(observed[3].next, DEFAULT_DISCHARGE_SETTINGS);

    unsubscribe();
    await saveDischargeSettings({ templateCase: "lung" }, { storage, runtime });
    assert.equal(observed.length, 4);
  });

  it("handles invalidated extension context (missing chrome.runtime.id or thrown storage error) without rejecting", async () => {
    assert.equal(isExtensionContextValid({ id: "ext-1" }), true);
    assert.equal(isExtensionContextValid({}), false);
    assert.equal(isExtensionContextValid(null), false);

    const invalidatedRuntime = { id: undefined };
    const throwingStorage = {
      async get() {
        throw new Error("Extension context invalidated.");
      },
      async set() {
        throw new Error("Extension context invalidated.");
      },
    };

    const loaded = await loadDischargeSettings({
      storage: throwingStorage,
      runtime: invalidatedRuntime,
    });
    assert.deepEqual(loaded, DEFAULT_DISCHARGE_SETTINGS);

    const loadedThrown = await loadDischargeSettings({
      storage: throwingStorage,
      runtime: { id: "ext-1" },
    });
    assert.deepEqual(loadedThrown, DEFAULT_DISCHARGE_SETTINGS);

    const saveInvalid = await saveDischargeSettings(
      { templateCase: "co" },
      { storage: throwingStorage, runtime: invalidatedRuntime }
    );
    assert.equal(saveInvalid.ok, false);
    assert.equal(saveInvalid.code, "CONTEXT_INVALIDATED");

    const saveThrown = await saveDischargeSettings(
      { templateCase: "co" },
      { storage: throwingStorage, runtime: { id: "ext-1" } }
    );
    assert.equal(saveThrown.ok, false);
    assert.equal(saveThrown.code, "CONTEXT_INVALIDATED");

    const noopUnsub = observeDischargeSettings(() => {}, {
      storageOnChanged: {
        addListener() {
          throw new Error("Extension context invalidated.");
        },
      },
      runtime: invalidatedRuntime,
    });
    assert.doesNotThrow(() => noopUnsub());
  });
});

describe("Discharge Phase 01: Staff Directory Parser & Service Worker API", () => {
  it("normalizes dm-nhan-vien payload and disambiguates VD01207 vs VD01772", () => {
    const samplePayload = {
      code: 0,
      data: [
        { id: 3506, ma: "VD001", ten: "Admin Bệnh viện Việt Đức" },
        { id: 4584, ma: "VD01207", ten: "Vũ Văn Cường", tenChucVu: "Phó trưởng khoa" },
        {
          id: 4604,
          ma: "VD01772",
          ten: "Vũ Văn Cường (B)",
          tenChucVu: "Quyền Trưởng Khoa - Người được ủy quyền",
        },
        // Duplicate code or incomplete records must be filtered cleanly
        { id: 9999, ma: "VD01207", ten: "Duplicate Code" },
        { id: 1000, ma: "", ten: "Missing Code" },
        { id: 1001, ma: "X01", ten: "   " },
      ],
    };

    const staff = normalizeStaffDirectory(samplePayload);
    assert.deepEqual(staff, [
      {
        id: 3506,
        ma: "VD001",
        ten: "Admin Bệnh viện Việt Đức",
        tenChucVu: null,
        label: "VD001 - Admin Bệnh viện Việt Đức",
      },
      {
        id: 4584,
        ma: "VD01207",
        ten: "Vũ Văn Cường",
        tenChucVu: "Phó trưởng khoa",
        label: "VD01207 - Vũ Văn Cường",
      },
      {
        id: 4604,
        ma: "VD01772",
        ten: "Vũ Văn Cường (B)",
        tenChucVu: "Quyền Trưởng Khoa - Người được ủy quyền",
        label: "VD01772 - Vũ Văn Cường (B)",
      },
    ]);
  });

  it("fetches active staff directory via Service Worker message handler and handles NO_TOKEN, 401, timeout & sender checks", async () => {
    // 1. NO_TOKEN
    const emptySession = createTrackedSessionStorage();
    const noTokenRes = await fetchStaffDirectory({
      storage: emptySession,
      fetchImpl: async () => {
        throw new Error("fetch must not run without token");
      },
    });
    assert.equal(noTokenRes.ok, false);
    assert.equal(noTokenRes.code, "NO_TOKEN");

    // 2. 401 UNAUTHORIZED clears session token
    const expiredSession = createTrackedSessionStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: "expired-jwt",
      [STORAGE_KEYS.TOKEN_CAPTURED_AT]: 1700000000000,
    });
    const unauthRes = await fetchStaffDirectory({
      storage: expiredSession,
      fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
    });
    assert.equal(unauthRes.ok, false);
    assert.equal(unauthRes.code, "UNAUTHORIZED");
    assert.equal(expiredSession.removeCalls, 1);
    assert.deepEqual(await expiredSession.get([STORAGE_KEYS.BEARER_TOKEN]), {});

    // 3. Timeout propagation
    const validSession = createTrackedSessionStorage({
      [STORAGE_KEYS.BEARER_TOKEN]: "valid-jwt",
    });
    const timeoutRes = await fetchStaffDirectory({
      storage: validSession,
      timeoutMs: 15,
      fetchImpl: (_url, { signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    });
    assert.equal(timeoutRes.ok, false);
    assert.equal(timeoutRes.code, "TIMEOUT");

    // 4. Full createMessageHandler integration (sender validation + GET_STAFF_DIRECTORY)
    const requestedUrls = [];
    const handler = createMessageHandler({
      storage: validSession,
      runtimeId: "ext-1",
      fetchImpl: async (url, init) => {
        requestedUrls.push({ url, auth: init.headers.Authorization });
        if (url === `${HIS_API_ORIGIN}/api/his/v1/dm-nhan-vien/tong-hop?${STAFF_DIRECTORY_QUERY}`) {
          return new Response(
            JSON.stringify({
              code: 0,
              data: [
                { id: 4584, ma: "VD01207", ten: "Vũ Văn Cường", tenChucVu: "Phó trưởng khoa" },
                { id: 4604, ma: "VD01772", ten: "Vũ Văn Cường (B)", tenChucVu: "Quyền Trưởng Khoa" },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    // Unauthorized sender blocked synchronously
    const forbidden = [];
    const keepOpenBad = handler(
      { type: MESSAGE_TYPES.GET_STAFF_DIRECTORY },
      { origin: "https://untrusted.example" },
      (res) => forbidden.push(res)
    );
    assert.equal(keepOpenBad, false);
    assert.equal(forbidden[0]?.code, "FORBIDDEN");

    // Authorized extension popup / HIS origin succeeds asynchronously
    const staffResponse = await new Promise((resolve) => {
      const keepOpen = handler(
        { type: MESSAGE_TYPES.GET_STAFF_DIRECTORY },
        { origin: HIS_WEB_ORIGIN },
        (res) => resolve(res)
      );
      assert.equal(keepOpen, true);
    });

    assert.equal(staffResponse.ok, true);
    assert.equal(staffResponse.data.length, 2);
    assert.equal(staffResponse.data[0].label, "VD01207 - Vũ Văn Cường");
    assert.equal(staffResponse.data[1].label, "VD01772 - Vũ Văn Cường (B)");
    assert.equal(requestedUrls[0].auth, "Bearer valid-jwt");
  });
});
