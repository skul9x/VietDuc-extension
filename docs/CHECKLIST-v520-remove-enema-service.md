# Live Chrome QA Checklist — v5.20 (Remove Technical Service "Thụt tháo" `09090090` & Update Cement Pre-Op)

**Origins under test:**
- LAN HIS Web + API: `http://10.212.1.100:2320` → `http://10.212.1.100:2301`
- External HIS Web + API: `https://his.vduh.org` → `https://api-his.vduh.org`

**Production bundle under test:** `extension/dist/` (built via `npm --prefix extension run build`).

> Run the checks below in Chrome with DevTools **Network** + **Elements** + **Application** open after loading the unpacked extension from `extension/dist/`.

---

## 1. Tab 2 UI Layout & Copy (`396px` Popup)

Kiểm tra trên **cả** `http://10.212.1.100:2320` và `https://his.vduh.org`:

- [ ] **Check 1.1 (2-step layout without `Thụt tháo` button):**
  - Mở Popup → Tab 2 **Làm Hội chẩn** → **Chuẩn bị trước mổ (CBM)**.
  - Xác nhận hiển thị đầy đủ:
    - `1. Chăm sóc cấp 2` (`#preop-care-btn[data-step="1"]`)
    - **`2. Thuốc cbm cs`** (`#preop-medicine-btn[data-step="2"]`) trải **toàn chiều rộng** (không còn lưới 2 cột `.preop-pair-actions`).
    - **Không còn** nút `Thụt tháo` (`#preop-enema-btn`) ở bất kỳ vị trí nào.
  - Xác nhận badge ban đầu ở trạng thái `IDLE` là **`Bước 1/2: Chờ CS cấp 2`**.
- [ ] **Check 1.2 (`CBM Bơm xi măng` copy & separation):**
  - Nút `CBM Bơm xi măng` nằm riêng trong vùng nét đứt `.preop-cement-group`.
  - Ghi chú phía dưới hiển thị **`Không Agatop/Stiprol`** (không còn chữ `"Không thụt tháo"`).
  - Tooltip (`title`) không còn đề cập `"Thụt tháo"`.
- [ ] **Check 1.3 (Light-Mode & focus-visible):**
  - Bật Dark Mode trên OS/DevTools → Popup giữ nguyên Light Mode, các nút `:focus-visible` sắc nét, không tràn ngang ở `396px`.

---

## 2. Standard 2-Step Spine Pre-Op Flow (`IDLE -> CARE_CREATED -> COMPLETED`)

- [ ] **Check 2.1 (Step 1 — `Chăm sóc cấp 2`):**
  - Chọn mẫu `Mổ lưng` hoặc `Mổ cổ` và `Ngày y lệnh`, bấm **`1. Chăm sóc cấp 2`**.
  - Xác nhận badge chuyển **`Bước 2/2: Chờ Thuốc & ký`**, thông báo chứa **`tiếp theo: Thuốc cbm cs`**, nút `2. Thuốc cbm cs` được mở khóa ngay (không cần qua bước trung gian).
  - Nút `CBM Bơm xi măng` vẫn mở khóa để có thể rẽ nhánh giữa luồng.
- [ ] **Check 2.2 (Step 2 — `Thuốc cbm cs`, bộ `21605` + fallback `Stiprol`):**
  - Bấm **`2. Thuốc cbm cs`**.
  - Xác nhận kê `Seduxen - 5mg` (`46074`) + `Agatop - 133ml` (`46161`), hoặc tự động thay thế **`Stiprol - 6.75g/9g`** (`46119`) kèm cảnh báo vàng nếu `Agatop` hết tồn kho.
  - Xác nhận `PATCH` `"Đồng ý"` trưởng khoa, `PUT /nb-dich-vu/stt-hien-thi`, và ký **`P088`** thành công.
  - Xác nhận badge chuyển **`Đã xong 2 bước CBM`**, cả 3 nút CBM (`Chăm sóc cấp 2`, `Thuốc cbm cs`, `CBM Bơm xi măng`) đều khóa (`disabled`).
- [ ] **Check 2.3 (DevTools Network — Zero obsolete `09090090` requests):**
  - Trong toàn bộ luồng trên (cả Step 1 & Step 2), kiểm tra Chrome DevTools **Network** xác nhận **0** request chứa:
    - `09090090` hoặc `17891`
    - `/api/his/v1/dm-dv-ky-thuat/tong-hop?timKiem=09090090`
    - `/api/his/v1/dm-quay-tiep-don/theo-tai-khoan`
    - `/api/his/v1/nb-dv-cdha-tdcn-pt-tt`

---

## 3. 1-Click `CBM Bơm xi măng` (`IDLE` & `CARE_CREATED`)

- [ ] **Check 3.1 (Từ `IDLE`):**
  - Bấm **`CBM Bơm xi măng`** trên bệnh nhân chưa tạo tờ điều trị CBM.
  - Xác nhận tạo tờ CS cấp 2, chỉ kê thuốc không phải `Agatop`/`Stiprol`, ký `P088`, khóa cả 3 nút CBM, badge **`Đã xong 2 bước CBM`**.
  - Thông báo hiển thị **`(đã bỏ qua Agatop/Stiprol)`** và **0** chữ `"Thụt tháo"`.
  - DevTools Network xác nhận **0** request `09090090`, `dm-quay-tiep-don`, `nb-dv-cdha-tdcn-pt-tt`, hay `stip`.
- [ ] **Check 3.2 (Từ `CARE_CREATED`):**
  - Tạo `1. Chăm sóc cấp 2` trước, sau đó bấm **`CBM Bơm xi măng`**.
  - Xác nhận tái sử dụng `toDieuTriId` hiện có (**0** lệnh `POST /nb-to-dieu-tri` trùng lặp).
- [ ] **Check 3.3 (Cảnh báo thuốc thụt đã kê sẵn thủ công):**
  - Trên tờ `CARE_CREATED` đã có `Agatop` hoặc `Stiprol` kê tay trên HIS, bấm **`CBM Bơm xi măng`**.
  - Xác nhận hiển thị banner cảnh báo vàng không phá hủy (**0** request `DELETE`).

---

## 4. Upgrade Migration & Legacy Storage Pruning (`v5.19` → `v5.20`)

- [ ] **Check 4.1 (In-flight `ENEMA_ORDERED` session rehydration):**
  - Trong `chrome.storage.session`, giả lập phiên đang dở với `{ stage: "ENEMA_ORDERED", toDieuTriId: <id hợp lệ> }`.
  - Mở Popup → Tab 2: xác nhận tự động migrate & hiển thị **`Bước 2/2: Chờ Thuốc & ký`**, mở khóa `2. Thuốc cbm cs`.
  - Bấm `2. Thuốc cbm cs`: tái sử dụng `toDieuTriId` cũ (**0** tạo tờ điều trị mới) và chuyển sang `Đã xong 2 bước CBM`.
- [ ] **Check 4.2 (Legacy `hisReceptionCounter::*` cache pruning on `401`):**
  - Seed key `hisReceptionCounter::<origin>::<signerId>` cho cả LAN và VDUH trong `chrome.storage.session`.
  - Khi token trên 1 origin hết hạn (`401`), xác nhận chỉ key `hisReceptionCounter::*` của origin bị lỗi được xóa sạch; origin còn lại được giữ nguyên.

---

## 5. Independent `Suất ăn` & Standalone User Guide (`v5.20`)

- [ ] **Check 5.1 (`Suất ăn` `PT00.Trưa`):**
  - Xác nhận mục `Suất ăn` hoạt động độc lập cả trước và sau khi hoàn tất 2 bước CBM / `CBM Bơm xi măng`, khóa đúng theo từng ngày `dateKey`.
- [ ] **Check 5.2 (`guide.html` `v5.20`):**
  - Bấm nút `?` trên header Popup → xác nhận mở `src/guide/guide.html` hiển thị phiên bản **`v5.20`**.
  - Tìm `"bom xi mang"`, `"cbm"` → hiển thị luồng **2 bước `(1 → 2)`** và ghi chú **`Không Agatop/Stiprol`**.
  - Xác nhận **0** kết quả `"Thụt tháo"` / `"thut thao"`.
  - Bấm **`In / Lưu PDF`** (`Ctrl+P`) → các mục `<details>` mở rộng đầy đủ khi in và khôi phục lại sau khi đóng Print Preview.

---

## 6. Dual-Origin Sign-Off

| Check Group | `http://10.212.1.100:2320` | `https://his.vduh.org` | Reviewer | Date |
| --- | --- | --- | --- | --- |
| 1. Tab 2 UI Layout & Copy (`396px`) | [ ] | [ ] | | |
| 2. Standard 2-Step Flow & 0 `09090090` Network Calls | [ ] | [ ] | | |
| 3. 1-Click `CBM Bơm xi măng` (`IDLE` / `CARE_CREATED`) | [ ] | [ ] | | |
| 4. `ENEMA_ORDERED` Migration & `hisReceptionCounter::` Pruning | [ ] | [ ] | | |
| 5. Independent `Suất ăn` & `guide.html` (`v5.20`) | [ ] | [ ] | | |
