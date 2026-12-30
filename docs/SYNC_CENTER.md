# Sync Center & kiểm tra đơn lỗi

**Sync Center** (`/sync`): tổng Received / Synced / Pending / Processing / Failed / Duplicate / Needs Review; bảng theo Team (và dòng "Nơi ghi Order 2027 hiện tại") với trạng thái Gmail/Drive/Sheets, nhận/đồng bộ hôm nay, tỷ lệ thành công, lỗi gần nhất, lần retry kế tiếp.

Thao tác:
- **Retry All Recoverable Errors** (bỏ qua lỗi quyền 403 — cần cấp quyền trước)
- **Retry Team**, **Pause / Resume**, **Verify** (Test Connection chỉ đọc), **Preview Next Write**, mở Google Sheet
- Click một lỗi → Team, Account, Order ID, Tracking, thời gian, mô tả tiếng Việt, mã lỗi API, số lần retry, lần retry tiếp theo, **cách khắc phục**, nút Thử lại.

**Cần kiểm tra** (`/review`): Unknown Account, PDF lỗi, Missing Team, Duplicate/Conflict/Sheets mapping, Drive upload lỗi, Missing destination. Đơn chưa có Team chỉ được gán Team khi Admin bấm (theo mapping hiện tại của Account).

**All Orders**: lọc trạng thái *Lỗi*, chọn nhiều đơn → **Bulk Retry Sync** (mỗi đơn về đúng nơi ghi của nó). Click đơn → drawer có lịch sử đồng bộ, lỗi, audit.

**Notification Center** (chuông): cảnh báo gộp theo nguyên nhân + Team, tự đóng khi hết nguyên nhân; Xem / Đã đọc / Đã xử lý.

## Kiểm tra trước khi bật Auto Sync cho một Team
1. Test Connection: tất cả bước ✓ (quyền đọc, worksheet SAN PM, template hợp lệ, giá trị Team có trong dropdown).
2. Preview Mapping: dòng đích là dòng trống sau dữ liệu cuối; cột C/D/E/F/Y/AG đúng; không có ô công thức trong danh sách ghi.
3. Các Account của Team đã gán đúng Team/Seller (Accounts → lọc Team).
4. Xác nhận nơi ghi; đồng bộ thủ công 1 đơn mới → kiểm tra dòng trên Sheet → "Đã xác minh ghi thực tế".
5. Báo Seller ngừng dán tay đơn mới (tránh trùng) rồi bật Auto Sync.
