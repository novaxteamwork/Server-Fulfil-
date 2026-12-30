# Quản lý Team

Mỗi Team cấu hình độc lập (Teams → Sửa Team):
- **Gmail / Drive / Sheets connection** — chọn Google Account cho từng dịch vụ (để trống = Google Account cũ).
- **Spreadsheet ID / Worksheet "SAN PM" / GID** và **giá trị cột C (Team)** đúng như dropdown của file.
- **Tên thư mục Drive** trong `POD MANAGEMENT/` của Drive đã chọn.
- Mọi thay đổi connection được ghi vào `team_connection_history`.

## Nơi ghi của 10 Team mới (worksheet SAN PM, GID 0)
| Team | Spreadsheet ID | Giá trị cột C |
|---|---|---|
| DC (file "1. DP-PM TEAM ĐỨC") | 1JHyTsUJAyNP5U2IOa2Ypku1Heoa_sV1rN-_skk2dDZQ | Team Đức — **Admin xác nhận mapping** |
| Thảo | 1t-LTZAwS-zc_8ZovTk1SOq8CJHnp77rUpdhJDeJ1BMI | Team Thảo |
| Trâm | 19hjhWjPI5LVEF4bPCtZnGy8UBSgke_WivXi-LY5lCUE | Team Trâm |
| Trân | 1dZiN0qubKeRfCNBT3BlaFVm07dgsTaQVzmn6RTxk7gM | Team Trân |
| Diệu | 1yQh9PKH6iWT22rKwT-lMP1yeWkPqQWWEIzsOiGi9O8M | Team Diệu |
| Quốc | 1ZnwHOaARo7rPlm-qgqydUqQuG_WkETDnKh1YGtxcB6Y | Quốc |
| Quyền | 1XnLjWGXpnlzWlRp1xNLjXBqsL6ZAmmMU39yYTLtSUBg | Team Quyền |
| Sơn | 1yjwKJVgi_nAP82AX_DbSAPEx_0zhNKpR2jVOQr0yorg | Team Sơn |
| Trọng | 1DTP_RF8yka9Va6LklJGi7LndBRqmXgClHpzPa389Enc | Team Trọng |
| Thành | 15a4hzaWZUzGY2_a0mf9-iL0TALOnG2RNHnJ72Mwvftc | Team Thành |

NovaX giữ nguyên nơi ghi Order 2027 ("2. DP-PM TEAM TÀI"). Không có nơi ghi dự phòng giữa các Team; không dùng file "TỔNG FF" / "TIKTOK TEAM US".

## Kích hoạt một Team (thứ tự)
1. Share file Sheets của Team cho Google Account của Team (Editor) — làm thủ công.
2. Team → tab Google Sheets → **Test Connection** (chỉ đọc: quyền, worksheet, 39 cột A:AM, vị trí cột theo tiêu đề, dropdown cột C, công thức).
3. Nếu có ghi chú mapping (DC) → **Xác nhận mapping**.
4. Tab Google Drive → tạo/kiểm tra thư mục Team (không public, không đổi quyền chia sẻ).
5. **Xác nhận nơi ghi** → **Bật Auto Sync**. Chỉ đơn mới từ lúc bật được đồng bộ.

## Dynamic Column Mapping
Tiêu đề được so khớp theo chuẩn hoá (bỏ khoảng trắng thừa, `(*)`, xuống dòng, hoa/thường — không fuzzy). Nếu một cột bị dời vị trí, Test Connection báo rõ cột nào và **chặn ghi riêng Team đó** — không bao giờ ghi nhầm cột. Các cột công thức (Month, ID Order, Base Cost, phí, Total cost, ROI, Key, Mã code, Image MT/MS, ARRAYFORMULA/MAP/SCAN) không bao giờ bị ghi.
