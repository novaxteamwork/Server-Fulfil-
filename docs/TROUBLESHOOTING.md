# Xử lý sự cố

| Hiện tượng | Nguyên nhân | Cách xử lý |
|---|---|---|
| Team "Tạm dừng" + lỗi 403 | Google Account đang kết nối không có quyền Editor | Share file cho đúng email (Gmail Connection) → Team → Tiếp tục |
| 404 | Sai Spreadsheet ID/GID hoặc file bị xoá | Sửa Team → URL đúng → Test Connection |
| "Cấu trúc tiêu đề SAN PM đã thay đổi" | Tiêu đề bị sửa/cột bị chèn | Sửa lại tiêu đề trong file → Test Connection → Tiếp tục |
| "Giá trị Team không có trong dropdown" | `sheet_team_value` khác dropdown cột C | Sửa Team → giá trị cột C cho đúng |
| Đơn "Chưa phân Team" | Account chưa gán Team | Accounts → gán Team → Cần kiểm tra → Gán Team cho đơn |
| Email vào Needs Review "Không xác định được tài khoản" | Alias/iCloud chưa khai báo | Thêm Account hoặc sửa alias → Label Inbox → chọn Account |
| Hàng chờ đứng lâu | Quota 429, mất mạng, máy ngủ | Tự chạy tiếp; xem Sync Center (thời điểm retry) |
| "Mất phản hồi từ Google" | Timeout khi ghi | Hệ thống tự đọc lại xác minh trước khi ghi lại — không tạo dòng trùng |
| Google OAuth mất kết nối | Token bị thu hồi/hết hạn | Settings → Kết nối lại Google (đúng Gmail tổng) |

Máy ngủ (Sleep): tiến trình tạm dừng; khi mở máy, worker tự chạy tiếp từ hàng chờ trong DB.
Nhật ký: Activity Logs (lọc theo Team/sự kiện/ngày), log server `data/live-server.log`.
