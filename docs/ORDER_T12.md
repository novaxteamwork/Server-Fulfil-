# Đồng bộ trang Order → Google Sheets "Poshmark US T12"

Đồng bộ **một chiều** (Web Local → Sheet), độc lập hoàn toàn với Order 2027 → SAN PM.

- Spreadsheet `19Od1c5x5uKxTJwS9Bl3rKqNhyqbnp06ZSTZJyi71Srk`, worksheet `Poshmark US T12`, GID `1406764604`.
- Trước mỗi lần ghi, ứng dụng kiểm tra lại ID, tên worksheet, GID và tiêu đề 34 cột A:AH. Sai → dừng, báo lỗi.
- Code: `server/t12/` (core.js: hàm thuần + guard; engine.js: đọc/lập kế hoạch/ghi/xác minh/hàng chờ; routes.js: API `/api/t12/*`; fake.js: bảng giả lập Demo/test). Giao diện: `web/src/T12Sync.jsx`.
- Database: bảng `sheet_sync`, `sheet_sync_log` (migration v5, chỉ thêm bảng). Khoá: module + đơn + spreadsheet + GID (không dùng số dòng).

## Cột
- **Không bao giờ ghi** (guard chặn trước khi gửi Google API): D Team, H Mã đơn, N Roi, Y, AD Mockup, AE Design. (Từ 27/12/2026 cột U Mockup MT **được ghi**.)
- **Vùng khoá trên Sheet**: I:L đang được bảo vệ, tài khoản ứng dụng không có quyền sửa → để seller điền. Nếu chủ Sheet cấp quyền, ứng dụng tự ghi Type/Size/Color/Earning (khớp dropdown).
- A STT: để trống (Sheet không có một quy tắc đánh số thống nhất). M Cost: seller điền. P Status: chỉ ghi "Chưa đi" nếu dropdown có (hiện không có → để trống).
- C: ngày bán trong email (serial ngày native) + định dạng `DATE d/m/yyyy` (46382 hiển thị 26/12/2026); nếu email không có thì lấy Date của trang Order.
- Q: **nguyên URL Google Drive** của label PDF (stringValue), liên kết native trỏ đúng URL đó, chữ xanh #1155CC gạch chân, căn trái — giống Q1505:Q1508. Không đổi màu nền.
- U: **nguyên URL Google Drive** của Mockup MT (từ `orders.mockup_mt` hoặc ảnh đã upload trong bảng `mockups`; không tải/upload lại). Công thức AD `IMAGE(… REGEXEXTRACT(U…))` giữ nguyên và tự hiển thị ảnh (file cần chia sẻ "Anyone with the link"). URL không phải Drive (ảnh tạm từ email) → không ghi.
- Mockup upload chậm: đơn vẫn đồng bộ, đánh dấu *Mockup Pending*; khi upload xong, worker xác minh đúng dòng (tracking / File ID label) và chỉ ghi ô U nếu còn trống. U seller đã nhập → giữ nguyên.
- Mỗi ô có định dạng (C, Q, U) là một `updateCells` riêng với field mask chính xác; guard từ chối mọi field mask khác.
- Chống trùng so sánh Drive File ID (Q dạng "PDF" cũ hoặc URL đầy đủ mới đều nhận ra), không so sánh chữ hiển thị.
- AH: tracking dạng chuỗi.

### Sửa đơn đã ghi theo định dạng cũ (Settings → Google Sheets - Order → "Sửa đơn đã đồng bộ")
Xem trước (chỉ đọc): dòng, tracking, xác minh (Tracking/Tên acc/Buyer/File ID label), giá trị cũ → mới của C (chỉ định dạng ngày), Q (URL đầy đủ), U (Mockup MT nếu ô trống; ưu tiên database, thiếu thì lấy URL thật trong AB của SAN PM sau khi khớp tracking). Bấm **Xác nhận** mới ghi; ô bị ảnh hưởng được sao lưu (giá trị + định dạng) vào `data/backups/t12-repair-*.json`; không thêm dòng, không đổi trạng thái đồng bộ.
Nền xanh lá ở Q1509:Q1512 là do Conditional Formatting `=COUNTIF($Q:$Q; Q1)>1` (tô ô trùng) — 4 ô cùng chữ "PDF" bị coi là trùng; khi đổi sang URL riêng của từng file, nền xanh tự hết.
- Thiếu dữ liệu → bỏ qua ô, không ghi N/A, 0 hay chuỗi rỗng.

## Dòng đích
Dòng mẫu FDX đầu tiên **sau** dòng có dữ liệu cuối cùng (không lấp khoảng trống cũ). Dòng mẫu = Team FDx/FDX; Month, Team và các công thức H/N/AD/AE không bị coi là dữ liệu. Dòng có ghi chú/dữ liệu seller → bỏ qua, dùng dòng mẫu kế tiếp. Hết dòng mẫu → "Không còn dòng mẫu FDX phù hợp trong Poshmark US T12."

## Chống trùng
Tracking (AH), Drive ID của mọi phiên bản label (Q: chữ URL / liên kết native / rich text / HYPERLINK) → "Trùng đơn". Cùng Tên acc + ID Cus. + ngày mà không có tracking/label để đối chiếu → "Cần kiểm tra". Mất phản hồi khi ghi → đọc lại Sheet trước khi làm gì tiếp; một phần dữ liệu → "Cần kiểm tra".

## Auto Sync
Mặc định TẮT. Bật lần đầu → lưu mốc kích hoạt (không bao giờ reset). Chỉ đơn tạo sau mốc này mới tự vào hàng chờ (quét DB nên không sót đơn khi máy ngủ). Đơn cũ: chọn trên trang Order → "Đồng bộ đơn đã chọn" → xem trước → xác nhận.

## Label cập nhật
Poshmark cấp lại label cho đơn đã đồng bộ → trạng thái "Label cập nhật"; chỉ ghi lại Q và AH khi người dùng xác nhận (`/api/t12/label-update/apply`).

## Kiểm thử
`npm test` (test/unit/t12.test.js) và `node test/e2e/t12.mjs` — chỉ với server Demo (bảng giả lập).
