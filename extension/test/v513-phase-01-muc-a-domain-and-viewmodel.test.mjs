import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  HIS_API_ORIGIN,
  HIS_VDUH_API_ORIGIN,
  MESSAGE_TYPES,
  MUC_A_DEFAULT_FIELDS,
  MUC_A_DRAFT_DEBOUNCE_MS,
  MUC_A_DRAFT_MAX_ENTRIES,
  MUC_A_PHASES,
  MUC_A_REASON_MAX_LENGTH,
  MUC_A_REASON_WARN_THRESHOLD,
  MUC_A_REPORT_ID,
  MUC_A_SIGN_LEVEL,
  MUC_A_SIGN_POSITION,
  MUC_A_VITAL_RANGES,
  STORAGE_KEYS,
} from "../src/shared/constants.js";
import * as uiHelpers from "../src/shared/ui-helpers.js";
import * as mucADomain from "../src/shared/muc-a-domain.js";

const { computeMucADisplay } = uiHelpers;
const {
  buildMucAEditorGetUrl,
  buildMucAPutPayload,
  buildMucATrinhKyPayload,
  buildQuaTrinhBenhLy,
  buildTomTatBenhAn,
  escapeHtmlForEmr,
  extractReasonFromNgoaiKhoa,
  flattenMucADuLieu,
  formatMucAVitalsSummary,
  formatPlainTextToEmrHtml,
  generateRandomMucAVitals,
  getMucADraftFromMap,
  lowerFirstGraphemeVi,
  removeMucADraftFromMap,
  resolvePatientAge,
  resolvePatientGenderText,
  sanitizeMucADraftMap,
  upsertMucADraftMap,
} = mucADomain;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, "../src/shared");

function extractStaticImports(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const imports = [];
  const staticImportRe =
    /(?:^|\n)\s*(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let match;
  while ((match = staticImportRe.exec(source)) !== null) {
    imports.push(path.resolve(path.dirname(filePath), match[1]));
  }
  return { source, imports };
}

function createSampleEditorRecord(overrides = {}) {
  return {
    id: 603797,
    nbDotDieuTriId: 603797,
    gioiTinh: 1,
    tuoi: 37,
    ngaySinh: "1989-05-10T00:00:00+07:00",
    lyDoVaoVien: "HOS C45",
    mach: 78,
    nhietDo: 37,
    huyetApTamThu: 120,
    huyetApTamTruong: 80,
    nhipTho: 20,
    chiSoSong: {
      bmi: null,
      canNang: 60,
      chieuCao: 170,
      hoTro: null,
      huyetApTamThu: 120,
      huyetApTamTruong: 80,
      mach: 78,
      nhietDo: 37,
      nhipTho: 20,
      thoiGian: "2026-12-10T08:00:00+07:00",
    },
    cdChinh: [{ id: 123, ma: "M51.1", ten: "Thoát vị đĩa đệm" }],
    benhAn: { id: 603797, dsCdChinhId: [123] },
    keHoachDieuTri: { dieuTriTaiKhoa: "Ngoại cột sống" },
    duLieu1: { thanhTien: null },
    ...overrides,
  };
}

describe("v5.13 Phase 01: Shared Constants, Pure Mục A Domain & Upgraded computeMucADisplay", () => {
  it("1. verifies Mục A constants integrity and immutability", () => {
    assert.equal(MUC_A_SIGN_LEVEL, 1);
    assert.equal(MUC_A_SIGN_POSITION, 1);
    assert.equal(MUC_A_REASON_MAX_LENGTH, 100);
    assert.equal(MUC_A_REASON_WARN_THRESHOLD, 80);
    assert.equal(MUC_A_DRAFT_MAX_ENTRIES, 50);
    assert.equal(MUC_A_DRAFT_DEBOUNCE_MS, 400);

    assert.equal(Object.isFrozen(MUC_A_PHASES), true);
    assert.deepEqual(MUC_A_PHASES, {
      IDLE: "IDLE",
      CHECKING: "CHECKING",
      SAVING: "SAVING",
      SIGNING: "SIGNING",
      VERIFYING: "VERIFYING",
      DONE: "DONE",
    });

    assert.equal(Object.isFrozen(MUC_A_VITAL_RANGES), true);
    for (const key of ["mach", "nhietDo", "huyetApTamThu", "huyetApTamTruong", "nhipTho"]) {
      assert.equal(Object.isFrozen(MUC_A_VITAL_RANGES[key]), true);
    }
    assert.deepEqual(MUC_A_VITAL_RANGES, {
      mach: { min: 70, max: 100 },
      nhietDo: { min: 36.5, max: 37.0, step: 0.1 },
      huyetApTamThu: { min: 105, max: 130 },
      huyetApTamTruong: { min: 60, max: 70 },
      nhipTho: { min: 18, max: 21 },
    });

    assert.equal(Object.isFrozen(MUC_A_DEFAULT_FIELDS), true);
    assert.equal(Object.keys(MUC_A_DEFAULT_FIELDS).length, 14);
    assert.deepEqual(MUC_A_DEFAULT_FIELDS, {
      tienSuBanThan: "khỏe mạnh",
      tienSuGiaDinh: "KHOẺ",
      toanThan: "BN Tỉnh\nda niêm mạc bình thường",
      tuanHoan: "Tim đều T1 T2 rõ",
      hoHap: "Phổi thông khí được",
      tieuHoa: "Bụng mềm không chướng",
      thanTietNieu: "Hố thận hai bên không căng gồ",
      coXuongKhop: "Chưa phát hiện bất thường",
      taiMuiHong: "Chưa phát hiện bất thường",
      rangHamMat: "Chưa phát hiện bất thường",
      mat: "Chưa phát hiện bất thường",
      noiTiet: "Chưa phát hiện bất thường",
      tienLuong: "DÈ DẶT",
      huongDieuTriMoTa: "CHUYÊN KHOA",
    });

    assert.equal(Object.isFrozen(STORAGE_KEYS), true);
    assert.equal(STORAGE_KEYS.MUC_A_DRAFTS, "hisMucADrafts");

    assert.equal(Object.isFrozen(MESSAGE_TYPES), true);
    assert.equal(MESSAGE_TYPES.AUTO_FILL_AND_SIGN_MUC_A, "AUTO_FILL_AND_SIGN_MUC_A");
    assert.equal(MESSAGE_TYPES.MUC_A_PROGRESS_UPDATED, "MUC_A_PROGRESS_UPDATED");
  });

  it("2. verifies Unicode Vietnamese lowercasing, reason extraction, and EMR HTML escaping", () => {
    assert.equal(lowerFirstGraphemeVi(""), "");
    assert.equal(lowerFirstGraphemeVi("   "), "");
    assert.equal(lowerFirstGraphemeVi(null), "");
    assert.equal(lowerFirstGraphemeVi("Đau vùng cổ gáy"), "đau vùng cổ gáy");
    // NFD decomposed "Ăn" ("A" + U+0306 + "n") and "Ấn" ("A" + U+0302 + U+0301 + "n")
    assert.equal(lowerFirstGraphemeVi("A\u0306n ngủ kém"), "ăn ngủ kém");
    assert.equal(lowerFirstGraphemeVi("A\u0302\u0301n đau"), "ấn đau");
    // Uppercase abbreviations still lowercase the first grapheme
    assert.equal(lowerFirstGraphemeVi("CSTL đau lan chân T"), "cSTL đau lan chân T");
    assert.equal(lowerFirstGraphemeVi("TVĐĐ L4-L5"), "tVĐĐ L4-L5");

    assert.equal(extractReasonFromNgoaiKhoa(null), "");
    assert.equal(extractReasonFromNgoaiKhoa("   "), "");
    assert.equal(
      extractReasonFromNgoaiKhoa("  Đau vùng cổ gáy, đau tăng khi vận động  "),
      "Đau vùng cổ gáy"
    );
    assert.equal(extractReasonFromNgoaiKhoa("Đau lưng; tê chân trái"), "Đau lưng");
    assert.equal(extractReasonFromNgoaiKhoa("Yếu hai chân. Phản xạ giảm"), "Yếu hai chân");
    assert.equal(extractReasonFromNgoaiKhoa("Đau cột sống thắt lưng\nHạn chế vận động"), "Đau cột sống thắt lưng");
    assert.equal(extractReasonFromNgoaiKhoa("Đau cột sống thắt lưng\r\nHạn chế vận động"), "Đau cột sống thắt lưng");
    assert.equal(
      extractReasonFromNgoaiKhoa("Đau âm ỉ vùng thắt lưng nhiều tháng nay"),
      "Đau âm ỉ vùng thắt lưng nhiều tháng nay"
    );

    assert.equal(escapeHtmlForEmr(null), "");
    assert.equal(
      escapeHtmlForEmr(`<script>alert("x")</script> & 'a' -> < 5cm`),
      `&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;a&#39; -&gt; &lt; 5cm`
    );
    assert.equal(
      formatPlainTextToEmrHtml("Dòng 1 -> < 5cm\r\n<script>x</script>\nDòng 3"),
      "Dòng 1 -&gt; &lt; 5cm<br>&lt;script&gt;x&lt;/script&gt;<br>Dòng 3"
    );
  });

  it("3. verifies deterministic vitals generator and demographics resolution", () => {
    const minVitals = generateRandomMucAVitals(() => 0);
    assert.deepEqual(minVitals, {
      mach: 70,
      nhietDo: 36.5,
      huyetApTamThu: 105,
      huyetApTamTruong: 60,
      nhipTho: 18,
    });

    const maxVitals = generateRandomMucAVitals(() => 0.999999);
    assert.deepEqual(maxVitals, {
      mach: 100,
      nhietDo: 37.0,
      huyetApTamThu: 130,
      huyetApTamTruong: 70,
      nhipTho: 21,
    });

    // Out-of-bounds / NaN RNG clamping
    assert.deepEqual(generateRandomMucAVitals(() => -5), minVitals);
    assert.deepEqual(generateRandomMucAVitals(() => Number.NaN), minVitals);
    assert.deepEqual(generateRandomMucAVitals(() => 1.5), maxVitals);

    // All 6 nhietDo 0.1-step buckets (36.5..37.0)
    const nhietDoBuckets = [0, 0.17, 0.34, 0.51, 0.68, 0.85].map(
      (u) => generateRandomMucAVitals(() => u).nhietDo
    );
    assert.deepEqual(nhietDoBuckets, [36.5, 36.6, 36.7, 36.8, 36.9, 37.0]);
    assert.equal(
      formatMucAVitalsSummary(minVitals),
      "M 70 · 36.5°C · HA 105/60 · NT 18"
    );

    // Gender mapping
    assert.equal(resolvePatientGenderText({ gioiTinh: 1 }), "nam");
    assert.equal(resolvePatientGenderText({ gioiTinh: "1" }), "nam");
    assert.equal(resolvePatientGenderText({ gioiTinh: 2 }), "nữ");
    assert.equal(resolvePatientGenderText({ gioiTinh: "2" }), "nữ");
    assert.equal(resolvePatientGenderText({ gioiTinh: 0 }), null);
    assert.equal(resolvePatientGenderText({ gioiTinh: null }), null);
    assert.equal(resolvePatientGenderText({ gioiTinh: true }), null);

    // Direct tuoi (number + numeric integer string + 0) and rejection of negative/boolean/fractional
    assert.equal(resolvePatientAge({ tuoi: 37 }), 37);
    assert.equal(resolvePatientAge({ tuoi: "37" }), 37);
    assert.equal(resolvePatientAge({ tuoi: 0 }), 0);
    assert.equal(resolvePatientAge({ tuoi: -1 }), null);
    assert.equal(resolvePatientAge({ tuoi: true }), null);
    assert.equal(resolvePatientAge({ tuoi: 37.5 }), null);
    assert.equal(resolvePatientAge({ tuoi: "" }), null);

    // Local-calendar ngaySinh fallback without UTC off-by-one drift
    const beforeBirthday = new Date(2026, 11, 10, 0, 15, 0); // Dec 10, 2026 local 00:15
    assert.equal(
      resolvePatientAge({ tuoi: null, ngaySinh: "1989-12-11T00:00:00Z" }, beforeBirthday),
      36
    );
    assert.equal(
      resolvePatientAge({ tuoi: null, ngaySinh: "1989-12-10T23:59:59Z" }, beforeBirthday),
      37
    );
    // Fallback when tuoi is invalid (-5) but ngaySinh is valid
    assert.equal(
      resolvePatientAge({ tuoi: -5, ngaySinh: "1990-01-01" }, beforeBirthday),
      36
    );
    // Invalid calendar date or future date -> null
    assert.equal(resolvePatientAge({ ngaySinh: "2000-02-30" }, beforeBirthday), null);
    assert.equal(resolvePatientAge({ ngaySinh: "2026-12-11" }, beforeBirthday), null);
    assert.equal(resolvePatientAge({}, beforeBirthday), null);

    // MISSING_PATIENT_DEMOGRAPHICS throws cleanly before PUT
    assert.throws(
      () =>
        buildMucAPutPayload({
          editorRecord: createSampleEditorRecord({ gioiTinh: null }),
          patientId: 603797,
          ngoaiKhoaText: "Đau cổ gáy",
        }),
      (err) => err.code === "MISSING_PATIENT_DEMOGRAPHICS"
    );
    assert.throws(
      () =>
        buildMucAPutPayload({
          editorRecord: createSampleEditorRecord({
            tuoi: null,
            ngaySinh: "2099-01-01",
          }),
          patientId: 603797,
          ngoaiKhoaText: "Đau cổ gáy",
          nowDate: beforeBirthday,
        }),
      (err) => err.code === "MISSING_PATIENT_DEMOGRAPHICS"
    );
  });

  it("4. verifies buildMucAEditorGetUrl, buildMucAPutPayload, flattenMucADuLieu, and buildMucATrinhKyPayload", () => {
    const getUrlDefault = buildMucAEditorGetUrl(603797);
    assert.equal(
      getUrlDefault,
      `${HIS_API_ORIGIN}/api/his/v1/nb-benh-an-muc-a/603797?maManHinh=006&maViTri=00601&chiDinhTuLoaiDichVu=201&kySo=true&maPhieuKy=P123&nbDotDieuTriId=603797&baoCaoId=463&khongIn=false`
    );
    const getUrlVduh = buildMucAEditorGetUrl(
      "603797",
      { maPhieu: "P123", baoCaoId: 463, kySo: true, khongIn: false },
      `${HIS_VDUH_API_ORIGIN}/`
    );
    assert.ok(getUrlVduh.startsWith(`${HIS_VDUH_API_ORIGIN}/api/his/v1/nb-benh-an-muc-a/603797?`));

    // Template rendering: trailing period stripped + preserved "lí do" + 6 exact lines
    assert.equal(
      buildQuaTrinhBenhLy("Đau vùng cổ gáy."),
      "Theo bệnh nhân kể lại, bệnh nhân bị đau vùng cổ gáy từ lâu. Chưa điều trị gì đợt này vào Bệnh viện Việt Đức khám và điều trị. "
    );
    assert.equal(
      buildTomTatBenhAn({
        genderText: "nam",
        age: 37,
        reasonText: "CSTL đau...",
        ngoaiKhoaText: "CSTL đau.\nHạn chế vận động < 5cm",
      }),
      [
        "Bệnh nhân nam 37 tuổi, vào viện với lí do cSTL đau. Khám thấy:",
        "Bệnh nhân tỉnh, da niêm mạc hồng",
        "Không sốt",
        "CSTL đau.<br>Hạn chế vận động &lt; 5cm",
        "Tim đều, T1, T2 rõ",
        "Phổi không ran, thông khí tốt",
      ].join("<br>")
    );

    const originalRecord = createSampleEditorRecord({
      chiSoSong: {
        bmi: 20.8,
        canNang: 60,
        chieuCao: 170,
        hoTro: "Không",
        huyetApTamThu: 120,
        huyetApTamTruong: 80,
        mach: 78,
        nhietDo: 37,
        nhipTho: 20,
        thoiGian: "2026-12-10T08:00:00+07:00",
      },
    });
    const recordSnapshot = JSON.stringify(originalRecord);

    const putResult = buildMucAPutPayload({
      editorRecord: originalRecord,
      patientId: 603797,
      formMeta: { baoCaoId: 463, maPhieu: "P123", kySo: true, khongIn: false },
      ngoaiKhoaText: "Đau vùng cổ gáy, đau tăng khi vận động\nKhông tê tay < 5cm",
      reasonText: "Đau vùng cổ gáy.",
      rng: () => 0,
    });

    assert.equal(JSON.stringify(originalRecord), recordSnapshot);
    assert.equal(putResult.resolvedReason, "Đau vùng cổ gáy.");
    assert.equal(putResult.genderText, "nam");
    assert.equal(putResult.age, 37);

    const { payload } = putResult;
    assert.equal(Object.hasOwn(payload, "id"), false);
    assert.equal(payload.baoCaoId, "463");
    assert.equal(payload.nbDotDieuTriId, "603797");
    assert.equal(payload.chiDinhTuLoaiDichVu, "201");
    assert.equal(payload.khongIn, "false");
    assert.equal(payload.kySo, "true");
    assert.equal(payload.maManHinh, "006");
    assert.equal(payload.maPhieuKy, "P123");
    assert.equal(payload.maViTri, "00601");
    assert.deepEqual(payload.duLieu1, { thanhTien: null });

    // All 14 default fields overwritten verbatim as plain text (literal \n in toanThan)
    for (const [fieldKey, expectedVal] of Object.entries(MUC_A_DEFAULT_FIELDS)) {
      assert.equal(payload[fieldKey], expectedVal);
    }
    assert.equal(payload.toanThan, "BN Tỉnh\nda niêm mạc bình thường");

    // Identical ngoaiKhoa & thanKinh, escaped lyDoDenKham, trailing "." stripped in narratives
    const expectedHtmlNgoaiKhoa = "Đau vùng cổ gáy, đau tăng khi vận động<br>Không tê tay &lt; 5cm";
    assert.equal(payload.ngoaiKhoa, expectedHtmlNgoaiKhoa);
    assert.equal(payload.thanKinh, expectedHtmlNgoaiKhoa);
    assert.equal(payload.lyDoDenKham, "Đau vùng cổ gáy.");
    assert.equal(
      payload.quaTrinhBenhLy,
      "Theo bệnh nhân kể lại, bệnh nhân bị đau vùng cổ gáy từ lâu. Chưa điều trị gì đợt này vào Bệnh viện Việt Đức khám và điều trị. "
    );
    assert.ok(
      payload.tomTatBenhAn.startsWith(
        "Bệnh nhân nam 37 tuổi, vào viện với lí do đau vùng cổ gáy. Khám thấy:<br>"
      )
    );

    // Nested chiSoSong updated while preserving canNang/chieuCao/bmi/hoTro/thoiGian and top-level vitals/lyDoVaoVien
    assert.deepEqual(payload.chiSoSong, {
      bmi: 20.8,
      canNang: 60,
      chieuCao: 170,
      hoTro: "Không",
      thoiGian: "2026-12-10T08:00:00+07:00",
      mach: 70,
      nhietDo: 36.5,
      huyetApTamThu: 105,
      huyetApTamTruong: 60,
      nhipTho: 18,
    });
    assert.equal(payload.mach, 78);
    assert.equal(payload.nhietDo, 37);
    assert.equal(payload.huyetApTamThu, 120);
    assert.equal(payload.huyetApTamTruong, 80);
    assert.equal(payload.nhipTho, 20);
    assert.equal(payload.lyDoVaoVien, "HOS C45");

    // Missing chiSoSong defaults sibling keys to null
    const noVitalsResult = buildMucAPutPayload({
      editorRecord: createSampleEditorRecord({ chiSoSong: null, duLieu1: null }),
      patientId: 603797,
      ngoaiKhoaText: "Đau cổ gáy",
      rng: () => 0.999999,
    });
    assert.deepEqual(noVitalsResult.payload.chiSoSong, {
      canNang: null,
      chieuCao: null,
      bmi: null,
      hoTro: null,
      thoiGian: null,
      mach: 100,
      nhietDo: 37.0,
      huyetApTamThu: 130,
      huyetApTamTruong: 70,
      nhipTho: 21,
    });
    assert.deepEqual(noVitalsResult.payload.duLieu1, { thanhTien: null });

    // INVALID_INPUT on blank ngoaiKhoa or reason > 100 chars
    assert.throws(
      () =>
        buildMucAPutPayload({
          editorRecord: originalRecord,
          patientId: 603797,
          ngoaiKhoaText: "   ",
        }),
      (err) => err.code === "INVALID_INPUT"
    );
    assert.throws(
      () =>
        buildMucAPutPayload({
          editorRecord: originalRecord,
          patientId: 603797,
          ngoaiKhoaText: "Đau cổ gáy",
          reasonText: "A".repeat(101),
        }),
      (err) => err.code === "INVALID_INPUT"
    );

    // flattenMucADuLieu: 1-level flatten, omits uniqKey & duLieu1_thanhTien, filters __proto__/constructor/prototype at both levels
    const pollutedSaved = JSON.parse(
      JSON.stringify({
        baoCaoId: "463",
        nbDotDieuTriId: "603797",
        uniqKey: "should-be-omitted",
        chiSoSong: payload.chiSoSong,
        benhAn: { id: 603797, maBenhAn: "BA01" },
        duLieu1: { thanhTien: null },
        nestedObj: { safeChild: "yes" },
      }).replace(
        '"nestedObj":{',
        '"__proto__":{"pollutedTop":true},"constructor":{"bad":1},"prototype":{"bad2":1},"nestedObj":{"__proto__":{"pollutedChild":true},"constructor":{"badChild":1},'
      )
    );
    const duLieu = flattenMucADuLieu(pollutedSaved);
    assert.equal(Object.hasOwn(duLieu, "uniqKey"), false);
    assert.equal(Object.hasOwn(duLieu, "duLieu1_thanhTien"), false);
    assert.equal(duLieu.baoCaoId, 463);
    assert.deepEqual(duLieu.duLieu1, { thanhTien: null });
    assert.equal(duLieu.chiSoSong_mach, 70);
    assert.equal(duLieu.chiSoSong_nhietDo, 36.5);
    assert.equal(duLieu.benhAn_maBenhAn, "BA01");
    assert.equal(duLieu.nestedObj_safeChild, "yes");
    assert.equal({}.pollutedTop, undefined);
    assert.equal({}.pollutedChild, undefined);
    assert.equal(Object.hasOwn(duLieu, "__proto__"), false);
    assert.equal(Object.hasOwn(duLieu, "constructor"), false);
    assert.equal(Object.hasOwn(duLieu, "prototype"), false);
    assert.equal(Object.hasOwn(duLieu, "nestedObj_constructor"), false);

    // buildMucATrinhKyPayload wire format + validation
    const trinhKy = buildMucATrinhKyPayload({
      duLieu,
      patientId: 603797,
      formMeta: { baoCaoId: 463, soPhieu: "603797" },
      nguoiKyId: 4576,
    });
    assert.deepEqual(
      {
        baoCaoId: trinhKy.baoCaoId,
        soPhieu: trinhKy.soPhieu,
        nbDotDieuTriId: trinhKy.nbDotDieuTriId,
        khoaChiDinhId: trinhKy.khoaChiDinhId,
        khoaThucHienId: trinhKy.khoaThucHienId,
        chuKySo: trinhKy.chuKySo,
        viTri: trinhKy.viTri,
        nguoiKyId: trinhKy.nguoiKyId,
      },
      {
        baoCaoId: MUC_A_REPORT_ID,
        soPhieu: "603797",
        nbDotDieuTriId: "603797",
        khoaChiDinhId: null,
        khoaThucHienId: null,
        chuKySo: 1,
        viTri: 1,
        nguoiKyId: 4576,
      }
    );
    assert.equal(Object.hasOwn(trinhKy.duLieu, "uniqKey"), false);
    assert.throws(
      () => buildMucATrinhKyPayload({ duLieu, patientId: 603797, nguoiKyId: 0 }),
      /nguoiKyId/
    );
  });

  it("5. verifies LRU-50 draft map helpers, sanitization, and immutability", () => {
    const rawWithUnsafe = JSON.parse(
      '{"__proto__":{"ngoaiKhoa":"evil","updatedAt":999},"constructor":{"ngoaiKhoa":"evil"},"603797":{"ngoaiKhoa":"Đau cổ","lyDoOverride":"","updatedAt":1000},"bad":{"ngoaiKhoa":"   "}}'
    );
    const snapshot = JSON.stringify(rawWithUnsafe);

    const sanitized = sanitizeMucADraftMap(rawWithUnsafe);
    assert.equal(JSON.stringify(rawWithUnsafe), snapshot);
    assert.equal(Object.hasOwn(sanitized, "__proto__"), false);
    assert.equal(Object.hasOwn(sanitized, "constructor"), false);
    assert.equal(Object.hasOwn(sanitized, "bad"), false);
    assert.deepEqual(sanitized["603797"], {
      ngoaiKhoa: "Đau cổ",
      lyDoOverride: null,
      updatedAt: 1000,
    });
    assert.equal({}.ngoaiKhoa, undefined);

    assert.deepEqual(getMucADraftFromMap(rawWithUnsafe, 603797), {
      ngoaiKhoa: "Đau cổ",
      lyDoOverride: null,
      updatedAt: 1000,
    });
    assert.equal(getMucADraftFromMap(rawWithUnsafe, "999999"), null);
    assert.equal(getMucADraftFromMap(rawWithUnsafe, "__proto__"), null);

    // Upsert 52 distinct patients -> capped at 50, oldest (1, 2) evicted
    let map = {};
    for (let i = 1; i <= 52; i += 1) {
      map = upsertMucADraftMap(
        map,
        String(100000 + i),
        { ngoaiKhoa: `Note ${i}`, lyDoOverride: i === 52 ? "Override 52" : null },
        i * 10
      );
    }
    assert.equal(Object.keys(map).length, MUC_A_DRAFT_MAX_ENTRIES);
    assert.equal(getMucADraftFromMap(map, "100001"), null);
    assert.equal(getMucADraftFromMap(map, "100002"), null);
    assert.ok(getMucADraftFromMap(map, "100003"));
    assert.equal(getMucADraftFromMap(map, "100052")?.lyDoOverride, "Override 52");

    // Touching an older entry preserves it while evicting the next oldest when adding #53
    map = upsertMucADraftMap(map, "100003", { ngoaiKhoa: "Touched 3" }, 99999);
    map = upsertMucADraftMap(map, "100053", { ngoaiKhoa: "Note 53" }, 100000);
    assert.equal(Object.keys(map).length, 50);
    assert.equal(getMucADraftFromMap(map, "100003")?.ngoaiKhoa, "Touched 3");
    assert.equal(getMucADraftFromMap(map, "100004"), null);

    // Blank upsert removes entry without mutating input map
    const mapSnapshot = JSON.stringify(map);
    const afterBlank = upsertMucADraftMap(map, "100053", { ngoaiKhoa: "  ", lyDoOverride: "" }, 100001);
    assert.equal(JSON.stringify(map), mapSnapshot);
    assert.equal(getMucADraftFromMap(afterBlank, "100053"), null);
    assert.equal(Object.keys(afterBlank).length, 49);

    const afterRemove = removeMucADraftFromMap(map, "100053");
    assert.equal(JSON.stringify(map), mapSnapshot);
    assert.equal(getMucADraftFromMap(afterRemove, "100053"), null);
  });

  it("6. verifies computeMucADisplay view-model matrix, re-export === identity, and shared purity", () => {
    const loading = computeMucADisplay({ loading: true });
    assert.equal(loading.badgeText, "Đang kiểm tra...");
    assert.equal(loading.badgeTone, "badge-muted");
    assert.equal(loading.showForm, false);
    assert.equal(loading.canSubmit, false);
    assert.equal(loading.openButtonText, "Mở Mục A [HC]");
    assert.equal(loading.openButtonCompact, false);

    const unchecked = computeMucADisplay({ checked: false, busy: true });
    assert.equal(unchecked.badgeText, "Chưa kiểm tra");
    assert.equal(unchecked.showForm, false);
    assert.equal(unchecked.canSubmit, false);

    const errorState = computeMucADisplay({
      checked: true,
      error: "Lỗi mạng HIS",
      mucA: { exists: false, signed: false },
    });
    assert.equal(errorState.badgeText, "Lỗi kiểm tra");
    assert.equal(errorState.badgeTone, "badge-warn");
    assert.equal(errorState.infoText, "Lỗi mạng HIS");
    assert.equal(errorState.showForm, false);

    const missing = computeMucADisplay({
      checked: true,
      mucA: { exists: false, signed: false },
    });
    assert.equal(missing.badgeText, "Không có");
    assert.equal(missing.showForm, false);

    // Unsigned empty
    const unsignedEmpty = computeMucADisplay({
      checked: true,
      mucA: { exists: true, signed: false },
      ngoaiKhoaText: "",
    });
    assert.equal(unsignedEmpty.badgeText, "Chưa ký");
    assert.equal(unsignedEmpty.badgeTone, "badge-warn");
    assert.equal(unsignedEmpty.infoText, "P123 · Chưa gán ký");
    assert.equal(unsignedEmpty.collapsed, false);
    assert.equal(unsignedEmpty.showForm, true);
    assert.equal(unsignedEmpty.openButtonText, "Mở ↗");
    assert.equal(unsignedEmpty.openButtonCompact, true);
    assert.equal(unsignedEmpty.reasonVisible, false);
    assert.equal(unsignedEmpty.canSubmit, false);
    assert.equal(unsignedEmpty.submitButtonText, "Làm mục A");

    // Unsigned filled + phases + 81-char warning + 101-char gate
    const filled = computeMucADisplay({
      checked: true,
      mucA: { exists: true, signed: false },
      ngoaiKhoaText: "Đau cổ gáy, lan vai T",
      hasDraft: true,
    });
    assert.equal(filled.reasonVisible, true);
    assert.equal(filled.reasonCharCount, "Đau cổ gáy".length);
    assert.equal(filled.showReasonCounter, false);
    assert.equal(filled.reasonOverLimit, false);
    assert.equal(filled.canSubmit, true);
    assert.equal(filled.showDraftIndicator, true);
    assert.equal(filled.showClearButton, true);

    assert.equal(
      computeMucADisplay({
        checked: true,
        busy: true,
        phase: MUC_A_PHASES.SAVING,
        mucA: { exists: true, signed: false },
        ngoaiKhoaText: "Đau cổ gáy",
      }).submitButtonText,
      "Đang lưu..."
    );
    assert.equal(
      computeMucADisplay({
        checked: true,
        busy: true,
        phase: MUC_A_PHASES.SIGNING,
        mucA: { exists: true, signed: false },
        ngoaiKhoaText: "Đau cổ gáy",
      }).submitButtonText,
      "Đang gán ký..."
    );
    assert.equal(
      computeMucADisplay({
        checked: true,
        busy: true,
        phase: MUC_A_PHASES.VERIFYING,
        mucA: { exists: true, signed: false },
        ngoaiKhoaText: "Đau cổ gáy",
      }).submitButtonText,
      "Đang xác nhận..."
    );

    const warn81 = computeMucADisplay({
      checked: true,
      mucA: { exists: true, signed: false },
      ngoaiKhoaText: "Đau cổ",
      reasonText: "x".repeat(81),
      reasonOverridden: true,
    });
    assert.equal(warn81.reasonCharCount, 81);
    assert.equal(warn81.showReasonCounter, true);
    assert.equal(warn81.reasonOverLimit, false);
    assert.equal(warn81.canSubmit, true);

    const over101 = computeMucADisplay({
      checked: true,
      mucA: { exists: true, signed: false },
      ngoaiKhoaText: "Đau cổ",
      reasonText: "x".repeat(101),
      reasonOverridden: true,
    });
    assert.equal(over101.reasonCharCount, 101);
    assert.equal(over101.showReasonCounter, true);
    assert.equal(over101.reasonOverLimit, true);
    assert.equal(over101.canSubmit, false);

    // Signed collapsed state
    const signed = computeMucADisplay({
      checked: true,
      mucA: { exists: true, signed: true, signerName: "BS Trần Văn C" },
      ngoaiKhoaText: "Đau cổ",
    });
    assert.equal(signed.badgeText, "Đã ký");
    assert.equal(signed.badgeTone, "badge-ok");
    assert.equal(signed.infoText, "P123 · Đã ký — BS Trần Văn C");
    assert.equal(signed.collapsed, true);
    assert.equal(signed.showForm, false);
    assert.equal(signed.openButtonText, "Mở Mục A [HC]");
    assert.equal(signed.openButtonCompact, false);
    assert.equal(signed.canSubmit, false);

    // Strict === identity for re-exports from ui-helpers.js -> muc-a-domain.js
    for (const exportName of [
      "extractReasonFromNgoaiKhoa",
      "formatMucAVitalsSummary",
      "sanitizeMucADraftMap",
      "getMucADraftFromMap",
      "upsertMucADraftMap",
      "removeMucADraftFromMap",
    ]) {
      assert.strictEqual(mucADomain[exportName], uiHelpers[exportName]);
    }

    // Static import boundaries
    const uiHelperImports = extractStaticImports(path.join(SHARED_DIR, "ui-helpers.js")).imports.map(
      (p) => path.basename(p)
    );
    for (const imp of uiHelperImports) {
      assert.ok(
        imp === "constants.js" || imp === "url-parser.js",
        `ui-helpers.js must import only constants.js/url-parser.js, found ${imp}`
      );
    }

    const mucADomainImports = extractStaticImports(path.join(SHARED_DIR, "muc-a-domain.js")).imports.map(
      (p) => path.basename(p)
    );
    assert.deepEqual(mucADomainImports.sort(), ["constants.js", "ui-helpers.js"]);
    assert.equal(mucADomainImports.includes("cover-sheet-domain.js"), false);

    // Shared purity audit: zero window / document / chrome tokens
    for (const fileName of ["constants.js", "ui-helpers.js", "muc-a-domain.js"]) {
      const source = fs.readFileSync(path.join(SHARED_DIR, fileName), "utf8");
      const codeOnly = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      assert.equal(
        /\b(window|document|chrome(?!-extension:))\b/.test(codeOnly),
        false,
        `${fileName} must remain pure without window/document/chrome`
      );
    }
  });
});
