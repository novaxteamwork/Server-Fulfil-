# POD Central — Hướng dẫn tổng quan Multi-Team

Ứng dụng quản trị tập trung cho nhiều Team trên **cùng một máy chủ local** (`http://localhost:5178`, chỉ lắng nghe 127.0.0.1).

## Mô hình dữ liệu
```
Admin → Teams → Sellers → Accounts → Orders (+ items, labels, mockups, sync records)
```
- **Team**: mã, tên, leader, màu, Google Sheets (SAN PM) riêng, thư mục Drive riêng, Auto Sync riêng.
- **Seller**: đối tượng quản lý (không đăng nhập web), thuộc một Team, quản lý nhiều Account.
- **Account**: ID nội bộ cố định, đúng một Team đang hoạt động; alias Gmail gắn với Account (không đổi khi chuyển Team).
- **Order**: lưu *snapshot* Team/Seller tại thời điểm nhận đơn. Chuyển Account/Seller sau này **không** đổi Team của đơn cũ.

## Luồng xử lý (Team Routing)
Email (Gmail tổng) → xác minh email label Poshmark → nhận diện Account (alias Delivered-To/To + email iCloud nguồn) → Seller → Team
→ thư mục Drive của Team → tạo đơn (snapshot Team) → upload Label/Mockup → hàng chờ đồng bộ → **Sheet của đúng Team** → đọc lại xác minh.

- Không xác định được Account → *Needs Review*, không tạo đơn.
- Account chưa có Team → đơn **vẫn được lưu** nhưng không ghi bất kỳ Google Sheets nào (không có Team mặc định), hiện ở *Cần kiểm tra → Missing Team*.
- Trước mỗi lần ghi, engine kiểm tra chéo đơn ↔ Team ↔ nơi ghi: đơn Team A không bao giờ ghi sang Sheet Team B.

## Chống ghi trùng giữa module cũ và mới
Nơi ghi của Team dùng **chung engine Order 2027**, chung bảng `o27_sync` (khoá: item + spreadsheet + gid) và chung khoá ghi tuần tự theo nơi ghi.
- Team chưa xác nhận nơi ghi riêng → đơn của Team đi theo **nơi ghi Order 2027 hiện tại** (như trước nâng cấp).
- Team đã xác nhận nơi ghi → đơn của Team **chỉ** đi về Sheet của Team; worker Order 2027 cũ bỏ qua các đơn này.
- Nếu Team dùng đúng file của Order 2027, hai module dùng chung bản ghi → không thể ghi một đơn hai lần.
- Poshmark US T12 là module riêng (sheet khác), không thay đổi.

## Các trang
| Trang | Đường dẫn |
|---|---|
| Dashboard | `/` |
| All Orders | `/all-orders` |
| Label Inbox | `/inbox` |
| Sync Center | `/sync` |
| Cần kiểm tra | `/review` |
| Teams / Team Detail | `/teams`, `/teams/:id` |
| Sellers / Accounts | `/sellers`, `/accounts` |
| Google Sheets / Drive / Gmail | `/integrations/sheets`, `/integrations/drive`, `/integrations/gmail` |
| Activity Logs / Settings | `/activity`, `/settings` |
| Order / Order 2027 (giữ nguyên) | `/orders`, `/orders-2027` |

Team Selector trên thanh trên cùng lọc Dashboard và các danh sách; lựa chọn được lưu lại.

## Thêm Team thứ 9 (hoặc thứ 50)
Không có giới hạn cứng. Vào **Teams → Thêm Team** và làm theo [TEAM_SETUP.md](TEAM_SETUP.md).

Xem thêm: [ACCOUNT_MAPPING.md](ACCOUNT_MAPPING.md) · [GOOGLE_SHEETS_ROUTING.md](GOOGLE_SHEETS_ROUTING.md) · [SYNC_CENTER.md](SYNC_CENTER.md) · [MIGRATION_AND_BACKUP.md](MIGRATION_AND_BACKUP.md) · [TROUBLESHOOTING.md](TROUBLESHOOTING.md)
