# Đồng bộ trang Order → Google Sheets "Poshmark US T12"

Đồng bộ **một chiều** (Web Local → Sheet), độc lập hoàn toàn với Order 2027 → SAN PM.

- Spreadsheet `19Od1c5x5uKxTJwS9Bl3rKqNhyqbnp06ZSTZJyi71Srk`, worksheet `Poshmark US T12`, GID `1406764604`.
- Trước mỗi lần ghi, ứng dụng kiểm tra lại ID, tên worksheet, GID và tiêu đề 34 cột A:AH. Sai → dừng, báo lỗi.
- Code: `server/t12/` (core.js: hàm thuần + guard; engine.js: đọc/lập kế hoạch/ghi/xác minh/hàng chờ; routes.js: API `/api/t12/*`; fake.js: bảng giả lập Demo/test). Giao diện: `web/src/T12Sync.jsx`.
- Database: bảng `sheet_sync`, `sheet_sync_log` (migration v5, chỉ thêm bảng). Khoá: module + đơn + spreadsheet + GID (không dùng số dòng).

## Cột
- **Không bao giờ ghi** (guard chặn trước khi gửi Google API): D Team, H Mã đơn, N Roi, U Mockup MT, Y, AD Mockup, AE Design.
- **Vùng khoá trên Sheet**: I:L đang được bảo vệ, tài khoản ứng dụng không có quyền sửa → để seller điền. Nếu chủ Sheet cấp quyền, ứng dụng tự ghi Type/Size/Color/Earning (khớp dropdown).
- A STT: để trống (Sheet không có một quy tắc đánh số thống nhất). M Cost: seller điền. P Status: chỉ ghi "Chưa đi" nếu dropdown có (hiện không có → để trống).
- C: ngày bán trong email (số ngày native), nếu email không có thì lấy Date của trang Order. Q: chữ **PDF** (đỏ #C81E1E, đậm, căn giữa) có liên kết native tới file Drive. AH: tracking dạng chuỗi.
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
