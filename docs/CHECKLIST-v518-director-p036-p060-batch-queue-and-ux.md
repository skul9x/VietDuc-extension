# Checklist QA Thủ Công — v5.18 (Persistent Director L2 P036/P060 Batch Queue & Light-Mode UX)

**Phạm vi kiểm tra:** Hai origin HIS Việt Đức:
- LAN: `http://10.212.1.100:2320` (API: `http://10.212.1.100:2301`)
- Domain: `https://his.vduh.org` (API: `https://api-his.vduh.org`)

**Bản build kiểm tra:** `extension/dist/` (đã build qua `npm --prefix extension run build`).

---

## 1. Auto-Enqueue Sau Khi Gán Kí 4 Tờ (D1)

Kiểm tra trên **cả** `http://10.212.1.100:2320` và `https://his.vduh.org`:

- [ ] **Chế độ Ra viện (`Gán kí 4 tờ ra viện`):**
  - Mở hồ sơ nội trú chưa gán thủ trưởng `P036`/`P060`.
  - Bấm **`Gán kí 4 tờ ra viện`** -> khi hoàn tất (hoặc hoàn tất một phần với ít nhất 1 tờ thành công):
    - Card **`Thủ trưởng (P036, P060)`** (`#director-queue-section`) tự động thêm bệnh nhân vào danh sách chờ (`hisDirectorL2Queue::vduh-his`).
    - DevTools Network xác nhận không phát sinh thêm HTTP request `/noi-tru/{id}` thừa trong luồng 4 tờ.
    - Nút **`+ Lưu DS`** tự chuyển thành **`✓ Đã lưu`**.
- [ ] **Chế độ Chuyển tuyến (`Gán kí 4 tờ chuyển tuyến`):**
  - Lặp lại với hồ sơ chuyển tuyến -> bệnh nhân cũng được tự động đưa vào danh sách chờ thủ trưởng khi `existingCount > 0 && !allAssigned`.
- [ ] **Gán kí thủ công tại chỗ:**
  - Nút **`+ Lưu DS`** thêm bệnh nhân vào hàng đợi và đổi sang **`✓ Đã lưu`**.
  - Nút **`Gán ngay`** (có `title`/`aria-label="Gán kí thủ trưởng (P036, P060)"`) thực hiện gán kí thủ trưởng ngay cho bệnh nhân hiện tại khi C1 đã ký số.
  - Nút **`Xóa DS`** xóa toàn bộ danh sách khi không có batch đang chạy.

---

## 2. Lưu Trữ Bền Vững Qua Restart & Termination MV3 Service Worker (D4)

- [ ] **Đóng/mở lại Chrome:**
  - Thêm ít nhất 2 bệnh nhân vào danh sách chờ `Thủ trưởng (P036, P060)`.
  - Đóng hoàn toàn Chrome và mở lại.
  - Mở popup trên cả LAN và `his.vduh.org` -> danh sách chờ vẫn còn nguyên đầy đủ tên BN, mã hồ sơ, và badge trạng thái từng phiếu (`P036`, `P060`).
- [ ] **Kiểm tra MV3 Service Worker bị dừng (lưu ý DevTools keep-alive):**
  - **Quan trọng:** Đóng cửa sổ DevTools của Service Worker (`Inspect views: service worker`) vì DevTools đang mở sẽ tạm ngưng bộ đếm idle 30 giây của Chrome.
  - Chờ > 30 giây (hoặc dừng thủ công trong `chrome://serviceworker-internals`), sau đó mở lại popup -> queue đọc lại từ `chrome.storage.local` chính xác, và nếu có trạng thái `"running"` mồ côi do crash thì tự động phục hồi về `"pending"`.

---

## 3. Giữ Lại Bệnh Nhân Hoàn Thành Một Phần (`P036 ✓` + `P060 chờ C1`) (D3)

- [ ] Chuẩn bị 2 bệnh nhân trong danh sách:
  - BN A có `P036` đã ký C1 (sẵn sàng C2) và `P060` chưa ký số C1.
  - BN B có `P036` đã ký C1 (sẵn sàng C2).
- [ ] Bấm **`Gán kí hàng loạt`** (lượt 1):
  - BN B hoàn tất -> **tự xóa** khỏi danh sách chờ.
  - BN A gán xong `P036` -> **được giữ lại** trong danh sách với pill `P036 ✓` và `P060 chờ C1`.
- [ ] Ký số C1 cho `P060` của BN A trên HIS, sau đó bấm **`Gán kí hàng loạt`** (lượt 2):
  - BN A gán xong `P060` -> **tự xóa** khỏi danh sách chờ, danh sách về trạng thái rỗng.

---

## 4. Mở Hồ Sơ 1-Click & Đồng Bộ Cross-Origin (D2, D4)

- [ ] **Mở hồ sơ bệnh nhân 1-click:**
  - Trên `http://10.212.1.100:2320`: bấm tên bệnh nhân trong hàng đợi -> mở tab mới `http://10.212.1.100:2320/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{patientId}`.
  - Trên `https://his.vduh.org`: bấm tên bệnh nhân trong hàng đợi -> mở tab mới `https://his.vduh.org/quan-ly-noi-tru/chi-tiet-nguoi-benh-noi-tru/{patientId}`.
  - Dòng ứng với bệnh nhân đang mở trên tab hiện tại được tô nổi bật (`.is-current-patient`).
- [ ] **Đồng bộ Cross-Origin với token độc lập:**
  - Thêm BN từ LAN (`10.212.1.100:2320`), chuyển sang tab `https://his.vduh.org` -> thấy cùng danh sách BN ngay lập tức.
  - Xác nhận token đăng nhập giữa `10.212.1.100:2301` và `https://api-his.vduh.org` hoàn toàn tách biệt (đăng xuất 1 bên không xóa token bên kia).

---

## 5. Trạng Thái Chưa Đăng Nhập & Route Không Phải Bệnh Nhân Nội Trú

- [ ] **Chưa đăng nhập nhưng có hàng đợi đã lưu:**
  - Mở Tab 1 trước khi đăng nhập HIS -> danh sách bệnh nhân đã lưu **vẫn hiển thị**, nút **`Gán kí hàng loạt`** bị `disabled`, có thông báo tiếng Việt hướng dẫn đăng nhập rõ ràng.
- [ ] **Route không phải chi tiết bệnh nhân (danh sách NB / `/kham-benh/...`):**
  - Card **`#director-queue-section`** vẫn hiển thị trên Tab 1 để xem và chạy gán kí hàng loạt.
  - Dòng thao tác bệnh nhân hiện tại (**`#director-sign-group`**) được **ẩn** gọn gàng.

---

## 6. Progressbar, Accessibility, Bàn Phím & Xử Lý Lỗi `401`

- [ ] **Progressbar & Reduced Motion:**
  - Khi chạy batch: thanh tiến độ `role="progressbar"` cập nhật `aria-valuenow` (`0–100`) và `aria-valuetext` rõ ràng.
  - Bật `prefers-reduced-motion: reduce` trong OS/DevTools -> không có animation giật/chuyển động mạnh.
- [ ] **Điều hướng bàn phím & phục hồi focus:**
  - Di chuyển bằng `Tab` / `Shift+Tab` qua toàn bộ control trong `#director-queue-section`: vòng `:focus-visible` rõ nét.
  - Xóa 1 dòng trong hàng đợi bằng bàn phím -> focus chuyển sang nút xóa dòng liền kề (hoặc nút không disabled gần nhất).
  - Xóa dòng cuối cùng -> focus rơi về `#director-queue-list` (`tabindex="-1"`), không bị rơi về `document.body` hay nút disabled.
- [ ] **Xử lý lỗi `401 UNAUTHORIZED`:**
  - Khi token hết hạn hoặc bị thu hồi giữa batch -> batch dừng ngay an toàn, hiển thị banner đăng nhập, và **giữ nguyên** các bệnh nhân chưa hoàn tất trong hàng đợi.

---

## 7. Ký Xác Nhận QA

| Origin | Người kiểm tra | Ngày | Kết quả | Ghi chú |
|---|---|---|---|---|
| `http://10.212.1.100:2320` | | | ⬜ Pass / ⬜ Fail | |
| `https://his.vduh.org` | | | ⬜ Pass / ⬜ Fail | |
