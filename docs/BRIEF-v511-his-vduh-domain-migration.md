# 💡 BRIEF: Chuyển đổi Tên miền HIS Ngoài viện sang https://his.vduh.org (v5.11)

**Ngày tạo:** 2026-12-08  
**Trạng thái:** Draft — Ready for Review / `/plan`

---

## 1. VẤN ĐỀ CẦN GIẢI QUYẾT

- Tên miền HIS truy cập ngoài viện thực tế là `https://his.vduh.org`, nhưng cấu hình hiện tại đang ghi nhầm thành `https://his.vdug.org` tại:
  - `extension/manifest.json` (`host_permissions`, `content_scripts`, `web_accessible_resources`),
  - `extension/src/shared/constants.js` (`HIS_VDUG_ORIGIN`, `id: "vdug"`),
  - 2 comment JSDoc (`extension/src/background/his-api-service.js`, `extension/src/shared/ui-helpers.js`),
  - 34 file test dưới `extension/test/`,
  - và các checklist kiểm thử trong `docs/`.
- Khi mở `https://his.vduh.org`, extension không inject content script, `chrome.webRequest` không bắt được Bearer token, và Popup không nhận diện được trang HIS hợp lệ.

---

## 2. GIẢI PHÁP ĐỀ XUẤT (ĐÃ CHỐT)

- **Thay thế hoàn toàn** `https://his.vdug.org` → `https://his.vduh.org` (không giữ domain cũ nhằm đảm bảo nguyên tắc quyền tối thiểu MV3 `host_permissions` và dọn sạch định danh sai chính tả).
- **Cấu hình API same-origin:** `webOrigin: "https://his.vduh.org"` và `apiOrigin: "https://his.vduh.org"` (`https://his.vduh.org/api/*`).
- **Giữ nguyên hoàn toàn cặp LAN nội bộ:** `http://10.212.1.100:2320` → `http://10.212.1.100:2301`.
- **Đổi tên hằng số & cấu hình đồng bộ:**
  - `extension/manifest.json`: thay `https://his.vdug.org/*` thành `https://his.vduh.org/*` ở cả 3 mục (`host_permissions`, `content_scripts.matches`, `web_accessible_resources.matches`).
  - `extension/src/shared/constants.js`: đổi `HIS_VDUG_ORIGIN` → `HIS_VDUH_ORIGIN = "https://his.vduh.org"` và `id: "vdug"` → `id: "vduh"`.
  - Cập nhật JSDoc ở `extension/src/background/his-api-service.js` và `extension/src/shared/ui-helpers.js`.
  - Cập nhật toàn bộ 34 file test dưới `extension/test/` sang `HIS_VDUH_ORIGIN` / `https://his.vduh.org` (kèm assertion xác nhận `https://his.vdug.org` không còn nằm trong allowlist).
  - Cập nhật các file checklist kiểm thử liên quan trong `docs/` (không chỉnh sửa các báo cáo audit lịch sử trong `docs/reports/`).
  - Chạy `npm --prefix extension run build` để cập nhật `extension/dist/` và `npm --prefix extension test` để đảm bảo 100% test pass (0 failures, 0 skipped).

---

## 3. ĐỐI TƯỢNG SỬ DỤNG

- **Primary:** Bác sĩ, điều dưỡng thao tác hồ sơ nội trú, hội chẩn, ra viện/chuyển tuyến và chuẩn bị mổ trên HIS nội bộ (`http://10.212.1.100:2320`) và HIS ngoài viện (`https://his.vduh.org`).

---

## 4. PHẠM VI

### 🚀 In-Scope (MVP):
- [ ] Cập nhật `extension/manifest.json` sang `https://his.vduh.org/*`.
- [ ] Đổi `HIS_VDUG_ORIGIN` / `"vdug"` → `HIS_VDUH_ORIGIN` / `"vduh"` trong `extension/src/shared/constants.js` và cập nhật JSDoc liên quan.
- [ ] Cập nhật toàn bộ 34 file test dưới `extension/test/` và kiểm tra negative assertion rằng `https://his.vdug.org` bị từ chối.
- [ ] Cập nhật các checklist kiểm thử liên quan dưới `docs/` (giữ nguyên `docs/reports/*` và các BRIEF lịch sử cũ).
- [ ] Build lại `extension/dist/` và pass toàn bộ test suite (`npm --prefix extension test` + `npm --prefix extension run build`).

### 🚫 Out-of-Scope:
- Không bổ sung tính năng nghiệp vụ mới hay thay đổi UI/luồng API hiện có.
- Không thay đổi cấu hình mạng LAN (`http://10.212.1.100:2320` / `:2301`).
- Không chỉnh sửa lịch sử trong `docs/reports/` hoặc các BRIEF các phiên bản trước.

---

## 5. ĐÁNH GIÁ ĐỘ PHỨC TẠP & RỦI RO KỸ THUẬT

- **Độ phức tạp:** 🟢 Dễ làm — thay đổi runtime rất gọn (chủ yếu 2 file `manifest.json` và `constants.js`), phần lớn khối lượng là cập nhật đồng bộ 34 file test và checklist, sau đó rebuild `extension/dist/`.
- **Rủi ro & lưu ý khi nghiệm thu trên Chrome thật:**
  1. **Xác nhận API origin thực tế:** Bản sửa giả định API chạy same-origin (`https://his.vduh.org/api/*`). Khi test thực tế trên `https://his.vduh.org`, cần F5 và xác nhận Popup hiện chip `his.vduh.org` + `Đã kết nối HIS` (nếu API thực tế chạy ở subdomain/port khác, sẽ cần bổ sung `apiOrigin` tương ứng).
  2. **Reload extension sau khi đổi `host_permissions`:** Cần bấm Reload trên `chrome://extensions` (hoặc nạp lại thư mục `extension/dist`) rồi F5 tab `https://his.vduh.org`.
  3. **Không ảnh hưởng cài đặt sẵn có:** Cài đặt bác sĩ/chế độ mặc định trong `chrome.storage.local` dùng chung nên vẫn giữ nguyên; session cũ gắn `his.vdug.org` trong `chrome.storage.session` sẽ tự cô lập/mất khi reload extension.

---

## 6. BƯỚC TIẾP THEO

→ Chạy `/plan` để lập kế hoạch thực thi chi tiết (danh sách file, kiểm tra static/bundle/test) trước khi chạy `/code`.
