# Import Account từ CSV

Trang **Import CSV**: kéo-thả file → xem trước → Áp dụng.

## Định dạng
`account_name,team_code,seller_code,icloud_email,gmail_alias` — UTF-8 (có/không BOM), thứ tự cột tuỳ ý, tối đa 1000 dòng. `team_code`/`seller_code` nhận **mã hoặc tên**, giữ nguyên dấu ("Trâm" ≠ "Trân").

## Trạng thái dòng
| Trạng thái | Ý nghĩa | Khi Áp dụng |
|---|---|---|
| Mới | Hợp lệ, chưa có | Tạo Account (bật, mốc kích hoạt = lúc import) |
| Đã có | Cùng tên + email iCloud | Bỏ qua — không ghi đè |
| Xung đột | Trùng tên hoặc email với Account/dòng khác | Bỏ qua |
| Cần kiểm tra | Team/Seller không xác định, tên miền nghi sai (vd. `ciloud.com`), thiếu email | Tạo Account **TẮT**, Admin sửa & xác nhận ở Accounts |
| Không hợp lệ | Thiếu tên, email sai định dạng | Không tạo |

- `gmail_alias` dùng chung (vd. `dongnamecom@gmail.com`) **không** phải lỗi. Cột "Gmail được gán thực tế" lấy theo Gmail connection của Team; dòng có Gmail khác CSV được tô sáng (vd. 22 Account NovaX → Gmail NovaX).
- Hệ thống **không tự sửa** email (US05 `@ciloud.com` → Cần kiểm tra).
- Import không bật theo dõi Gmail, không lấy đơn lịch sử, không đổi dữ liệu NovaX.
- **Xuất lỗi** tải về CSV các dòng không phải "Mới".
