# Google Sheets routing — template SAN PM dùng chung

- Mỗi Team một Spreadsheet ID + Worksheet GID riêng, worksheet **SAN PM**. File tham chiếu `12q2Kl…` chỉ dùng để tham khảo cấu trúc (và vẫn là nơi ghi Order 2027 hiện tại).
- Một engine dùng chung (module Order 2027) cho mọi Team — không có code riêng cho từng Team.
- Không bao giờ ghi vào: RULE ĐIỀN FORM, TỔNG HỢP, SAN DEPOP, PAYOUT PM, PAYOUT DP, BẢNG GIÁ, ACCOUNT, Poshmark US T12.

## Quy tắc cột (giữ nguyên như Order 2027)
| Cột | Nguồn |
|---|---|
| C – Team | `sheet_team_value` của Team (đúng dropdown file đó) |
| D – Seller | Seller theo mapping |
| E – Tên acc | Account Name |
| F, AG – Tracking | logic tracking đã xác nhận của Order 2027 |
| Y – Label | link PDF (hiển thị PDF) |
| AB – Mockup MT | logic hiện tại |
| O, P, R, S, X | **Không ghi** (công thức tài chính) |
| A, H, W | giữ cơ chế đang có của file (công thức/Apps Script) — không tự phát minh ID Order |

- Không ghi đè dữ liệu Seller đã nhập, không ghi cột kỹ thuật, không sửa công thức/Apps Script/BẢNG GIÁ.
- Thiếu trường nghiệp vụ → vẫn ghi đơn nhận diện an toàn, để Seller bổ sung.
- Chống formula injection: chữ từ email luôn được ghi dạng `stringValue` (Google không bao giờ hiểu là công thức); CSV xuất ra thêm `'` trước giá trị bắt đầu bằng `= + - @`.

## Quota & hàng chờ
- Một bộ giới hạn chung cho cả tài khoản Google: mặc định **45 đọc + 45 ghi / phút** (đổi ở *Google Sheets → Quota*).
- Hàng chờ bền vững trong SQLite; worker duy nhất xoay vòng công bằng giữa các Team, tối đa 10 đơn/Team/lượt; chỉ đọc Sheet của Team có việc cần làm.
- 429 → chờ theo `Retry-After` (hoặc lùi dần) + jitter; mỗi nơi ghi chỉ một tiến trình ghi tại một thời điểm.
- Ghi không chắc kết quả (mất phản hồi) → đọc lại xác minh trước, không tạo dòng mới.

## Lỗi theo phạm vi
- Toàn hệ thống: OAuth bị thu hồi, quota tài khoản, DB.
- Theo Team: mất quyền (403/404), sai worksheet, sai tiêu đề, vùng bảo vệ, dropdown → **chỉ tạm dừng Team đó**, đơn giữ trong hàng chờ, không retry liên tục; Team khác vẫn chạy.
- Theo đơn: PDF lỗi, thiếu tracking, trùng… → đơn đó vào Lỗi/Cần kiểm tra.
