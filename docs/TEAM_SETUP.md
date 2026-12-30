# Cấu hình một Team

## 1. Tạo Team
**Teams → Thêm Team**:
- *Team Name*, *Team Code* (chữ/số, vd. `NVX`), Leader, màu.
- *Spreadsheet URL*: dán link Google Sheets của Team (ID tự tách; `gid=` trong link được lấy làm Worksheet GID). Để trống GID → khi Test Connection hệ thống tự tìm worksheet tên **SAN PM** (không mặc định GID = 0).
- *Giá trị cột C (Team)*: đúng y như dropdown cột C trong file của Team (vd. `NovaX` hoặc `Team Đức`). Hệ thống không tự thêm chữ "Team".
- Không thể dùng cùng một Spreadsheet + GID cho hai Team (trừ khi tick xác nhận quản trị đặc biệt).

## 2. Cấp quyền cho Google Account đang kết nối
Mở file Google Sheets của Team → **Share** → thêm email Google đang kết nối (xem ở **Gmail Connection**) với quyền **Editor**. Hệ thống không tự đổi quyền chia sẻ.

## 3. Test Connection (chỉ đọc)
**Team Detail → Google Sheets → Test Connection**. Không ghi thử lên Sheet. Kết quả hiện riêng:
- Có quyền đọc
- Có quyền chỉnh sửa theo metadata (nếu xác định được qua vùng bảo vệ; thường là "chưa xác định")
- Template SAN PM hợp lệ (33 cột A:AG, chuẩn hoá khoảng trắng/hoa thường/(*)/xuống dòng/zero-width/NFC; chặn cột bị hoán đổi, dịch, thiếu, trùng)
- Giá trị Team có trong dropdown cột C
- Đã xác minh ghi thực tế hay chưa (chỉ "Đã xác minh" sau lần ghi thật đầu tiên thành công)

## 4. Preview Mapping → Xác nhận nơi ghi
*Preview Mapping* cho xem dòng và các ô sẽ ghi (không ghi gì). Bấm **Xác nhận nơi ghi** khi đã đúng. Từ lúc này đơn của Team chỉ ghi vào file này.

## 5. Bật Auto Sync
Bật công tắc **Auto Sync**. Thời điểm kích hoạt được lưu **một lần** — chỉ đơn tạo sau thời điểm đó được tự ghi; đơn lịch sử không bị đẩy. Tắt/bật lại không reset mốc.

## 6. Google Drive (tuỳ chọn)
**Team Detail → Google Drive → Tạo cấu trúc thư mục Team** (cần xác nhận; chỉ tạo thư mục, không upload, không chia sẻ). Sau đó **Sửa Team → bật "Lưu file đơn mới vào thư mục riêng của Team"**. Hoặc dán Folder ID có sẵn. File cũ không bị di chuyển.

## Tạm dừng / Archive
- *Tạm dừng đồng bộ*: đơn vẫn được lưu và nằm trong hàng chờ.
- *Tạm dừng nhận đơn*: đơn vẫn được lưu (không bỏ email) nhưng không tự ghi Sheet.
- *Archive*: chỉ khi Team không còn Account hoạt động; Team có đơn không bị xoá.

## Cấu hình 8 Team hiện tại
Với mỗi Team: tạo Team → dán URL file SAN PM của Team → nhập giá trị cột C → cấp quyền Editor → Test Connection → Preview → Xác nhận → gán Account/Seller → bật Auto Sync khi đã kiểm tra.
