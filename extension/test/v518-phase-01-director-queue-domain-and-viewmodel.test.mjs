import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as constants from "../src/shared/constants.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";
import * as referralDomain from "../src/shared/referral-domain.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

const {
  DIRECTOR_L2_BATCH_STAGGER_MS,
  DIRECTOR_L2_ITEM_STATUSES,
  DIRECTOR_L2_QUEUE_MAX_ENTRIES,
  DIRECTOR_L2_QUEUE_TTL_MS,
  HIS_API_ORIGIN,
  HIS_SHARED_WORKFLOW_SCOPE,
  HIS_VDUH_API_ORIGIN,
  HIS_VDUH_ORIGIN,
  HIS_WEB_ORIGIN,
  MESSAGE_TYPES,
  STORAGE_KEYS,
} = constants;

const {
  buildDirectorFormsSnapshot,
  buildPatientDetailWebUrl,
  computeDirectorL2QueueDisplay,
  computeDirectorL2QueueRowDisplay,
  computeDirectorTwoFormsDisplay,
  deriveDirectorQueueItemStatus,
  getDirectorL2BatchStateStorageKey,
  getDirectorL2QueueStorageKey,
  removeDirectorL2QueueItem,
  sanitizeDirectorFormsSnapshot,
  sanitizeDirectorL2BatchState,
  sanitizeDirectorL2Queue,
  sanitizeDirectorL2QueueItem,
  upsertDirectorL2Queue,
} = uiHelpers;

const REEXPORTED_NAMES = [
  "getDirectorL2QueueStorageKey",
  "getDirectorL2BatchStateStorageKey",
  "buildPatientDetailWebUrl",
  "buildDirectorFormsSnapshot",
  "sanitizeDirectorFormsSnapshot",
  "deriveDirectorQueueItemStatus",
  "sanitizeDirectorL2QueueItem",
  "sanitizeDirectorL2Queue",
  "upsertDirectorL2Queue",
  "removeDirectorL2QueueItem",
  "sanitizeDirectorL2BatchState",
  "computeDirectorL2QueueRowDisplay",
  "computeDirectorL2QueueDisplay",
];

function stripComments(sourceCode) {
  return sourceCode.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function extractStaticImportSpecifiers(sourceCode) {
  const codeOnly = stripComments(sourceCode);
  const specifiers = [];
  const staticImportRegex = /\bimport\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  let match;
  while ((match = staticImportRegex.exec(codeOnly)) !== null) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

describe("v5.18 Phase 01: Director L2 Queue Constants, Domain Snapshot & View-Models", () => {
  it("1. exports Director L2 constants, frozen statuses, storage prefixes, and 5 MESSAGE_TYPES", () => {
    assert.strictEqual(DIRECTOR_L2_QUEUE_MAX_ENTRIES, 100);
    assert.strictEqual(DIRECTOR_L2_QUEUE_TTL_MS, 14 * 24 * 60 * 60 * 1000);
    assert.strictEqual(DIRECTOR_L2_BATCH_STAGGER_MS, 200);

    assert.strictEqual(Object.isFrozen(DIRECTOR_L2_ITEM_STATUSES), true);
    assert.deepStrictEqual(DIRECTOR_L2_ITEM_STATUSES, {
      PENDING: "pending",
      RUNNING: "running",
      PARTIAL: "partial",
      WAITING_L1_DIGITAL: "waiting_l1_digital",
      ERROR: "error",
    });
    assert.throws(() => {
      DIRECTOR_L2_ITEM_STATUSES.PENDING = "mutated";
    }, TypeError);

    assert.strictEqual(STORAGE_KEYS.DIRECTOR_L2_QUEUE_ORIGIN_PREFIX, "hisDirectorL2Queue::");
    assert.strictEqual(STORAGE_KEYS.DIRECTOR_L2_BATCH_ORIGIN_PREFIX, "hisDirectorL2Batch::");

    assert.strictEqual(MESSAGE_TYPES.GET_DIRECTOR_L2_QUEUE_STATE, "GET_DIRECTOR_L2_QUEUE_STATE");
    assert.strictEqual(MESSAGE_TYPES.ADD_DIRECTOR_L2_QUEUE_ITEM, "ADD_DIRECTOR_L2_QUEUE_ITEM");
    assert.strictEqual(
      MESSAGE_TYPES.REMOVE_DIRECTOR_L2_QUEUE_ITEM,
      "REMOVE_DIRECTOR_L2_QUEUE_ITEM"
    );
    assert.strictEqual(MESSAGE_TYPES.CLEAR_DIRECTOR_L2_QUEUE, "CLEAR_DIRECTOR_L2_QUEUE");
    assert.strictEqual(MESSAGE_TYPES.RUN_DIRECTOR_L2_BATCH_SIGN, "RUN_DIRECTOR_L2_BATCH_SIGN");
  });

  it("2. resolves shared cross-origin storage keys and strictly validates buildPatientDetailWebUrl()", () => {
    for (const originOrScope of [
      HIS_WEB_ORIGIN,
      HIS_API_ORIGIN,
      HIS_VDUH_ORIGIN,
      HIS_VDUH_API_ORIGIN,
      HIS_SHARED_WORKFLOW_SCOPE,
      "",
      null,
      undefined,
    ]) {
      assert.strictEqual(
        getDirectorL2QueueStorageKey(originOrScope),
        "hisDirectorL2Queue::vduh-his"
      );
      assert.strictEqual(
        getDirectorL2BatchStateStorageKey(originOrScope),
        "hisDirectorL2Batch::vduh-his"
      );
    }

    assert.strictEqual(
      getDirectorL2QueueStorageKey("https://staging-his.example.com/some/path"),
      "hisDirectorL2Queue::https://staging-his.example.com"
    );
    assert.strictEqual(
      getDirectorL2BatchStateStorageKey("https://staging-his.example.com/some/path"),
      "hisDirectorL2Batch::https://staging-his.example.com"
    );

    assert.strictEqual(
      buildPatientDetailWebUrl(594441),
      `${HIS_WEB_ORIGIN}/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/594441`
    );
    assert.strictEqual(
      buildPatientDetailWebUrl(" 603797 ", "https://his.vduh.org///"),
      "https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/603797"
    );
    assert.strictEqual(
      buildPatientDetailWebUrl(12345, "http://10.212.1.100:2320/ignored?x=1"),
      "http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/12345"
    );

    for (const badId of [0, -1, 1.5, NaN, Infinity, "", "abc", null, undefined]) {
      assert.strictEqual(buildPatientDetailWebUrl(badId, HIS_VDUH_ORIGIN), null);
    }
    for (const badOrigin of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "ftp://his.vduh.org",
      "not-a-url",
      "https://user:pass@his.vduh.org",
      "",
      null,
    ]) {
      assert.strictEqual(buildPatientDetailWebUrl(594441, badOrigin), null);
    }
  });

  it("3. builds/sanitizes prototype-safe formsSnapshot and derives statuses accurately", () => {
    assert.strictEqual(buildDirectorFormsSnapshot(null), null);
    assert.strictEqual(buildDirectorFormsSnapshot({ forms: {} }), null);

    const readySnap = buildDirectorFormsSnapshot({
      forms: {
        P036: { exists: true, totalCount: 1, assignedCount: 0, readyCount: 1, blockedCount: 0 },
        P060: { exists: false, totalCount: 0, assignedCount: 0, readyCount: 0, blockedCount: 0 },
      },
    });
    assert.deepStrictEqual(readySnap, {
      P036: { total: 1, assigned: 0, ready: 1, waitingL1: 0, error: 0 },
    });
    assert.strictEqual(deriveDirectorQueueItemStatus(readySnap), DIRECTOR_L2_ITEM_STATUSES.PENDING);

    const partialSnap = buildDirectorFormsSnapshot({
      forms: {
        P036: { exists: true, totalCount: 1, assignedCount: 1, readyCount: 0, blockedCount: 0 },
        P060: { exists: true, totalCount: 2, assignedCount: 0, readyCount: 0, blockedCount: 2 },
      },
    });
    assert.deepStrictEqual(partialSnap, {
      P036: { total: 1, assigned: 1, ready: 0, waitingL1: 0, error: 0 },
      P060: { total: 2, assigned: 0, ready: 0, waitingL1: 2, error: 0 },
    });
    assert.strictEqual(
      deriveDirectorQueueItemStatus(partialSnap),
      DIRECTOR_L2_ITEM_STATUSES.PARTIAL
    );

    const waitingSnap = buildDirectorFormsSnapshot({
      forms: {
        P036: { exists: true, totalCount: 1, assignedCount: 0, readyCount: 0, blockedCount: 1 },
        P060: { exists: true, totalCount: 1, assignedCount: 0, readyCount: 0, blockedCount: 1 },
      },
    });
    assert.strictEqual(
      deriveDirectorQueueItemStatus(waitingSnap),
      DIRECTOR_L2_ITEM_STATUSES.WAITING_L1_DIGITAL
    );

    const errorSnap = buildDirectorFormsSnapshot(
      {
        forms: {
          P036: { exists: true, totalCount: 1, assignedCount: 0, readyCount: 1, blockedCount: 0 },
          P060: { exists: true, totalCount: 2, assignedCount: 0, readyCount: 1, blockedCount: 1 },
        },
      },
      [
        { formCode: "P060", attempted: true },
        { formCode: "P036", attempted: false },
      ]
    );
    assert.deepStrictEqual(errorSnap, {
      P036: { total: 1, assigned: 0, ready: 1, waitingL1: 0, error: 0 },
      P060: { total: 2, assigned: 0, ready: 0, waitingL1: 1, error: 1 },
    });
    assert.strictEqual(deriveDirectorQueueItemStatus(errorSnap), DIRECTOR_L2_ITEM_STATUSES.ERROR);
    assert.strictEqual(
      deriveDirectorQueueItemStatus(readySnap, { failedCount: 1 }),
      DIRECTOR_L2_ITEM_STATUSES.ERROR
    );

    const rawMalicious = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"P999":{"total":1},"P036":{"total":0,"assigned":0},"P060":{"total":2,"assigned":1,"ready":5,"waitingL1":1,"error":0}}'
    );
    const sanitized = sanitizeDirectorFormsSnapshot(rawMalicious);
    assert.deepStrictEqual(Object.keys(sanitized), ["P060"]);
    assert.deepStrictEqual(sanitized.P060, { total: 2, assigned: 1, ready: 0, waitingL1: 1, error: 0 });
    assert.strictEqual(({}).polluted, undefined);
    assert.strictEqual(sanitizeDirectorFormsSnapshot({ P036: { total: 0 } }), null);
  });

  it("4. sanitizes, deduplicates, expires, caps, upserts, removes queue items & batch state", () => {
    const now = 1_800_000_000_000;
    const expired = now - DIRECTOR_L2_QUEUE_TTL_MS - 1;

    assert.strictEqual(sanitizeDirectorL2QueueItem(null, now), null);
    assert.strictEqual(sanitizeDirectorL2QueueItem({ patientId: "abc" }, now), null);
    assert.strictEqual(sanitizeDirectorL2QueueItem({ patientId: 0 }, now), null);
    assert.strictEqual(
      sanitizeDirectorL2QueueItem({ patientId: 100, updatedAt: expired }, now),
      null
    );

    const validItem = sanitizeDirectorL2QueueItem(
      {
        patientId: "594441",
        maHoSo: " HS-01 ",
        patientName: " Nguyễn Văn A ",
        status: "bogus_status",
        formsSnapshot: { P036: { total: 1, assigned: 0, ready: 1, waitingL1: 0, error: 0 } },
        addedAt: now - 5000,
        updatedAt: now - 1000,
      },
      now
    );
    assert.deepStrictEqual(validItem, {
      patientId: "594441",
      maHoSo: "HS-01",
      patientName: "Nguyễn Văn A",
      formsSnapshot: { P036: { total: 1, assigned: 0, ready: 1, waitingL1: 0, error: 0 } },
      status: DIRECTOR_L2_ITEM_STATUSES.PENDING,
      lastMessage: null,
      addedAt: now - 5000,
      updatedAt: now - 1000,
    });

    const deduped = sanitizeDirectorL2Queue(
      [
        { patientId: "10", patientName: "Old 10", updatedAt: now - 5000 },
        { patientId: "20", patientName: "Tie 20", updatedAt: now - 1000 },
        { patientId: "10", patientName: "New 10", updatedAt: now - 2000 },
        { patientId: "30", patientName: "Tie 30", updatedAt: now - 1000 },
        { patientId: "99", patientName: "Expired", updatedAt: expired },
        { patientId: "bad" },
      ],
      now
    );
    assert.deepStrictEqual(
      deduped.map((entry) => [entry.patientId, entry.patientName]),
      [
        ["30", "Tie 30"],
        ["20", "Tie 20"],
        ["10", "New 10"],
      ]
    );

    const overflow = Array.from({ length: DIRECTOR_L2_QUEUE_MAX_ENTRIES + 15 }, (_, idx) => ({
      patientId: idx + 1,
      updatedAt: now - (DIRECTOR_L2_QUEUE_MAX_ENTRIES + 15 - idx) * 10,
    }));
    const capped = sanitizeDirectorL2Queue(overflow, now);
    assert.strictEqual(capped.length, DIRECTOR_L2_QUEUE_MAX_ENTRIES);
    assert.strictEqual(capped[0].patientId, String(DIRECTOR_L2_QUEUE_MAX_ENTRIES + 15));
    assert.strictEqual(capped[capped.length - 1].patientId, "16");

    const base = upsertDirectorL2Queue(
      [],
      {
        patientId: "594441",
        maHoSo: "HS-594",
        patientName: "BN Test",
        status: DIRECTOR_L2_ITEM_STATUSES.ERROR,
        lastMessage: "Lỗi mạng",
      },
      now - 10000
    );
    const preservedMsg = upsertDirectorL2Queue(
      base,
      { patientId: "594441", status: DIRECTOR_L2_ITEM_STATUSES.PARTIAL },
      now - 5000
    );
    assert.strictEqual(preservedMsg[0].addedAt, now - 10000);
    assert.strictEqual(preservedMsg[0].updatedAt, now - 5000);
    assert.strictEqual(preservedMsg[0].status, DIRECTOR_L2_ITEM_STATUSES.PARTIAL);
    assert.strictEqual(preservedMsg[0].lastMessage, "Lỗi mạng");
    assert.strictEqual(preservedMsg[0].maHoSo, "HS-594");
    assert.strictEqual(preservedMsg[0].patientName, "BN Test");

    const resetStatus = upsertDirectorL2Queue(
      preservedMsg,
      { patientId: "594441" },
      now
    );
    assert.strictEqual(resetStatus[0].addedAt, now - 10000);
    assert.strictEqual(resetStatus[0].status, DIRECTOR_L2_ITEM_STATUSES.PENDING);
    assert.strictEqual(resetStatus[0].lastMessage, null);

    const afterRemove = removeDirectorL2QueueItem(resetStatus, 594441, now);
    assert.deepStrictEqual(afterRemove, []);
    assert.strictEqual(resetStatus.length, 1);

    const batchState = sanitizeDirectorL2BatchState({
      running: 1,
      total: 4.9,
      completed: -2,
      assignedCount: 1,
      alreadySignedCount: 1,
      partialCount: 1,
      waitingL1Count: 0,
      failedCount: 1,
      authStopped: true,
      currentPatientId: "594441",
      currentPatientName: " BN A ",
      lastMessage: " Done ",
      startedAt: now - 1000,
      finishedAt: "bad",
    });
    assert.deepStrictEqual(batchState, {
      running: true,
      total: 4,
      completed: 0,
      assignedCount: 1,
      alreadySignedCount: 1,
      partialCount: 1,
      waitingL1Count: 0,
      failedCount: 1,
      authStopped: true,
      currentPatientId: "594441",
      currentPatientName: "BN A",
      lastMessage: "Done",
      startedAt: now - 1000,
      finishedAt: null,
    });
  });

  it("5. preserves all 9 legacy computeDirectorTwoFormsDisplay() fields and adds 3 new fields", () => {
    const unchecked = computeDirectorTwoFormsDisplay({
      checked: false,
      directorCode: "VD01207",
      directorName: "Vũ Văn Cường",
    });
    assert.strictEqual(unchecked.statusText, "Thủ trưởng (P036, P060): Chưa kiểm tra");
    assert.strictEqual(unchecked.statusTone, "badge-muted");
    assert.strictEqual(unchecked.buttonText, "Gán kí thủ trưởng");
    assert.strictEqual(unchecked.allAssigned, false);
    assert.strictEqual(unchecked.disabled, true);
    assert.strictEqual(unchecked.existingCount, 0);
    assert.strictEqual(unchecked.assignedCount, 0);
    assert.strictEqual(unchecked.readyCount, 0);
    assert.strictEqual(unchecked.blockedCount, 0);
    assert.strictEqual(unchecked.inlineButtonText, "Gán ngay");
    assert.strictEqual(unchecked.canEnqueue, false);
    assert.strictEqual(unchecked.directorSignerLabel, "VD01207 - Vũ Văn Cường");

    const partial = computeDirectorTwoFormsDisplay({
      checked: true,
      busy: false,
      directorTwoForms: { existingCount: 2, assignedCount: 1, readyCount: 0, blockedCount: 1 },
    });
    assert.strictEqual(
      partial.statusText,
      "Thủ trưởng (P036, P060): 1/2 đã gán (1 chờ ký số C1)"
    );
    assert.strictEqual(partial.statusTone, "badge-warn");
    assert.strictEqual(partial.disabled, false);
    assert.strictEqual(partial.inlineButtonText, "Gán ngay");
    assert.strictEqual(partial.canEnqueue, true);
    assert.strictEqual(partial.directorSignerLabel, "Chưa cấu hình");

    const busy = computeDirectorTwoFormsDisplay({
      checked: true,
      busy: true,
      directorTwoForms: { existingCount: 2, assignedCount: 0, readyCount: 2, blockedCount: 0 },
    });
    assert.strictEqual(busy.buttonText, "Đang gán kí thủ trưởng...");
    assert.strictEqual(busy.inlineButtonText, "Đang gán...");
    assert.strictEqual(busy.disabled, true);
    assert.strictEqual(busy.canEnqueue, true);

    const assigned = computeDirectorTwoFormsDisplay({
      checked: true,
      directorTwoForms: { existingCount: 2, assignedCount: 2, readyCount: 0, blockedCount: 0 },
      directorCode: "VD01207",
      directorName: "Vũ Văn Cường",
    });
    assert.strictEqual(assigned.statusText, "Thủ trưởng (P036, P060): Đã gán (2/2)");
    assert.strictEqual(assigned.statusTone, "badge-ok");
    assert.strictEqual(assigned.buttonText, "Đã gán kí thủ trưởng");
    assert.strictEqual(assigned.allAssigned, true);
    assert.strictEqual(assigned.disabled, true);
    assert.strictEqual(assigned.inlineButtonText, "Đã gán");
    assert.strictEqual(assigned.canEnqueue, false);
  });

  it("6. computes Director L2 queue row and panel view-models with dynamic running & ARIA fields", () => {
    const row = computeDirectorL2QueueRowDisplay(
      {
        patientId: "594441",
        maHoSo: "HS-594441",
        patientName: "Nguyễn Văn A",
        status: DIRECTOR_L2_ITEM_STATUSES.PARTIAL,
        lastMessage: "Chờ ký số C1 cho P060",
        formsSnapshot: {
          P036: { total: 1, assigned: 1, ready: 0, waitingL1: 0, error: 0 },
          P060: { total: 2, assigned: 1, ready: 0, waitingL1: 1, error: 0 },
        },
      },
      { activePatientId: "594441", running: true, currentBatchPatientId: "594441" }
    );
    assert.strictEqual(row.displayName, "Nguyễn Văn A");
    assert.strictEqual(row.metaText, "HS-594441 · ID 594441");
    assert.strictEqual(row.isCurrent, true);
    assert.strictEqual(row.status, DIRECTOR_L2_ITEM_STATUSES.RUNNING);
    assert.strictEqual(row.statusLabel, "Đang xử lý");
    assert.strictEqual(row.statusTone, "badge-info");
    assert.strictEqual(row.removeDisabled, true);
    assert.strictEqual(row.openAriaLabel, "Mở bệnh nhân Nguyễn Văn A (594441)");
    assert.strictEqual(row.removeAriaLabel, "Xóa bệnh nhân Nguyễn Văn A khỏi danh sách");
    assert.deepStrictEqual(row.formPills, [
      {
        code: "P036",
        text: "P036",
        tone: "badge-ok",
        tooltip: "P036 — Giấy ra viện: Đã gán Thủ trưởng",
      },
      {
        code: "P060",
        text: "P060 1/2",
        tone: "badge-warn",
        tooltip: "P060 — Giấy chứng nhận PT: Đã gán 1/2 phiếu",
      },
    ]);

    const pillRow = computeDirectorL2QueueRowDisplay({
      patientId: "600001",
      formsSnapshot: {
        P036: { total: 1, assigned: 0, ready: 0, waitingL1: 1, error: 0 },
        P060: { total: 1, assigned: 0, ready: 0, waitingL1: 0, error: 1 },
      },
    });
    assert.strictEqual(pillRow.formPills[0].text, "P036 chờ C1");
    assert.strictEqual(pillRow.formPills[0].tone, "badge-warn");
    assert.strictEqual(pillRow.formPills[1].text, "P060 lỗi");
    assert.strictEqual(pillRow.formPills[1].tone, "badge-error");
    assert.strictEqual(pillRow.removeDisabled, false);

    const readyRow = computeDirectorL2QueueRowDisplay({
      patientId: "600002",
      formsSnapshot: {
        P036: { total: 1, assigned: 0, ready: 1, waitingL1: 0, error: 0 },
      },
    });
    assert.strictEqual(readyRow.formPills[0].text, "P036 sẵn sàng");
    assert.strictEqual(readyRow.formPills[0].tone, "badge-info");
    assert.strictEqual(readyRow.formPills[0].tooltip, "P036 — Giấy ra viện: Sẵn sàng gán Thủ trưởng");

    const emptyDisplay = computeDirectorL2QueueDisplay({ queue: [] });
    assert.strictEqual(emptyDisplay.count, 0);
    assert.strictEqual(emptyDisplay.badgeText, "0 BN");
    assert.strictEqual(emptyDisplay.badgeTone, "badge-muted");
    assert.strictEqual(emptyDisplay.canRunBatch, false);
    assert.strictEqual(emptyDisplay.canClear, false);
    assert.strictEqual(emptyDisplay.progressPercent, 0);
    assert.strictEqual(emptyDisplay.progressValueText, "0/0 bệnh nhân (0%)");
    assert.strictEqual(emptyDisplay.progressVisible, false);
    assert.strictEqual(emptyDisplay.directorSignerLabel, "Chưa cấu hình");

    const unauthDisplay = computeDirectorL2QueueDisplay({
      queue: [{ patientId: "1" }, { patientId: "2" }],
      hasAuthToken: false,
      directorCode: "VD01207",
      directorName: "Vũ Văn Cường",
    });
    assert.strictEqual(unauthDisplay.badgeText, "Chờ gán: 2");
    assert.strictEqual(unauthDisplay.canRunBatch, false);
    assert.strictEqual(unauthDisplay.canClear, true);
    assert.strictEqual(unauthDisplay.buttonText, "Gán kí Thủ trưởng tất cả (2)");
    assert.strictEqual(unauthDisplay.directorSignerLabel, "VD01207 - Vũ Văn Cường");

    const runningDisplay = computeDirectorL2QueueDisplay({
      queue: [{ patientId: "1" }, { patientId: "2" }, { patientId: "3" }],
      batchState: {
        running: true,
        total: 3,
        completed: 1,
        currentPatientId: "2",
        currentPatientName: "BN Hai",
      },
      hasAuthToken: true,
      batchStateSanitized: true,
    });
    assert.strictEqual(runningDisplay.running, true);
    assert.strictEqual(runningDisplay.badgeText, "Đang chạy 1/3");
    assert.strictEqual(runningDisplay.buttonText, "Đang gán Thủ trưởng (1/3)...");
    assert.strictEqual(runningDisplay.canRunBatch, false);
    assert.strictEqual(runningDisplay.canClear, false);
    assert.strictEqual(runningDisplay.progressPercent, 33);
    assert.strictEqual(runningDisplay.progressValueText, "1/3 bệnh nhân (33%)");
    assert.strictEqual(runningDisplay.progressVisible, true);
    assert.match(runningDisplay.summaryText, /BN Hai/);

    const authStoppedDisplay = computeDirectorL2QueueDisplay({
      queue: [{ patientId: "2" }],
      batchState: { running: false, authStopped: true },
      hasAuthToken: false,
    });
    assert.match(authStoppedDisplay.summaryText, /hết phiên đăng nhập/i);

    const finishedDisplay = computeDirectorL2QueueDisplay({
      queue: [],
      batchState: {
        running: false,
        total: 5,
        completed: 5,
        assignedCount: 2,
        alreadySignedCount: 1,
        partialCount: 1,
        waitingL1Count: 0,
        failedCount: 1,
        finishedAt: 1_800_000_000_000,
      },
    });
    assert.strictEqual(
      finishedDisplay.summaryText,
      "Đã gán: 2 · Đã ký sẵn: 1 · 1 phần: 1 · Chờ C1: 0 · Lỗi: 1"
    );
  });

  it("7. preserves strict === re-export identity on referral-domain.js and pure import/code boundaries", () => {
    for (const name of REEXPORTED_NAMES) {
      assert.strictEqual(
        typeof uiHelpers[name],
        "function",
        `ui-helpers.js must export function ${name}`
      );
      assert.strictEqual(
        referralDomain[name],
        uiHelpers[name],
        `referral-domain.js must re-export ${name} with strict === identity`
      );
    }

    const constantsSource = fs.readFileSync(path.join(SHARED_DIR, "constants.js"), "utf8");
    const uiHelpersSource = fs.readFileSync(path.join(SHARED_DIR, "ui-helpers.js"), "utf8");

    assert.deepStrictEqual(extractStaticImportSpecifiers(constantsSource), []);
    const uiHelperImports = extractStaticImportSpecifiers(uiHelpersSource)
      .map((spec) => path.basename(spec))
      .sort();
    assert.deepStrictEqual(uiHelperImports, ["constants.js", "url-parser.js"]);

    for (const [fileName, source] of [
      ["constants.js", constantsSource],
      ["ui-helpers.js", uiHelpersSource],
    ]) {
      const codeOnly = stripComments(source);
      assert.strictEqual(/\bwindow\b/.test(codeOnly), false, `${fileName} must not reference window`);
      assert.strictEqual(/\bdocument\b/.test(codeOnly), false, `${fileName} must not reference document`);
      assert.strictEqual(/\bchrome\s*\./.test(codeOnly), false, `${fileName} must not reference chrome.*`);
      assert.strictEqual(
        /\.toISOString\s*\(/.test(codeOnly),
        false,
        `${fileName} must not call .toISOString()`
      );
    }
  });
});
