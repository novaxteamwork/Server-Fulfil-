# Multi Google Connection — Hướng dẫn cài đặt

POD Central chạy song song nhiều Google Account. Mỗi Account (connection) có OAuth token, Gmail cursor, Drive và quota Sheets riêng; lỗi của connection này không chặn connection khác.

| Connection | Email | Dùng cho |
|---|---|---|
| NovaX (`legacy`) | novaxteam.order@gmail.com | Team NovaX — giữ nguyên token, cursor, Drive, Sheets, Order 2027 hiện tại |
| POD Central (`podcentral`) | dongnamecom@gmail.com | 10 Team: DC, Thảo, Trâm, Trân, Diệu, Quốc, Quyền, Sơn, Trọng, Thành |

> Không dùng / không tự kết nối `metashop.work@gmail.com`.

## Lưu trữ token
- NovaX tiếp tục dùng khoá cũ `settings.google_tokens` (không di chuyển, không ghi đè).
- Connection mới lưu ở khoá riêng `settings.gc_tokens:<id>` trong DB local (file quyền 600). Token/secret không bao giờ trả về API, UI hay log.

## Kết nối Gmail mới (POD Central)
1. Mở **Google Connections** → card *POD Central* → **Connect**.
2. Google hiện màn hình chọn tài khoản (`prompt=select_account`, gợi ý sẵn `dongnamecom@gmail.com`). Chọn đúng tài khoản, cấp quyền Gmail (read-only), Drive (drive.file), Sheets.
3. Sau callback, hệ thống đọc email thật của token:
   - Đúng email → lưu token, trạng thái **Đã kết nối / Đã xác minh**.
   - Sai email → **không lưu**, báo "Sai Google Account", connection cũ giữ nguyên.
4. Bấm **Test Connection** (Gmail profile, Drive about/quota, Sheets metadata của file Team — chỉ đọc).

Redirect URI cần có trong Google Cloud OAuth client: `http://127.0.0.1:5178/oauth/callback` (đã dùng cho NovaX — không cần đổi credentials).

## Bật theo dõi Gmail
- **Start Monitoring** → mặc định chỉ xử lý email **mới từ thời điểm bật**; hoặc chọn mốc thời gian. Mốc chỉ đặt một lần.
- **Scan email cũ**: xem trước email trước mốc (chỉ đọc — không tạo đơn, không upload), chọn email để **nhập bổ sung**.
- Tối đa 2 Gmail theo dõi cùng lúc; mỗi Gmail một worker, không chạy trùng.

## Định tuyến
- Account được nhận diện theo email iCloud nguồn (header From / X-Forwarded / Reply-To) hoặc alias duy nhất — **không** dùng địa chỉ Gmail trung tâm hay email người mua.
- Gmail nhận đơn của Account = Account ghi đè → Gmail của Team → Gmail cũ.
- Email đến sai Gmail (Account NovaX ở Gmail mới, Account Team mới ở Gmail NovaX) → **Cần kiểm tra**, không tự định tuyến.
- Message ID được chống trùng theo từng Gmail; ngoài ra vẫn chống trùng theo hash PDF, tracking, mã đơn trên cả hai Gmail.

## Quota
- Giới hạn Sheets theo từng Google Account (Settings → quota) + trần chung của project (240/phút).

## OAuth Client riêng cho từng connection (v8)

- NovaX dùng OAuth Client cũ trong `settings.google_oauth` — không di chuyển, không ghi đè.
- Connection khác có `oauth_client_ref`. File Client nằm ở `data/credentials/<ref>/oauth_client.json`; thư mục có quyền 700, file có quyền 600 và nằm trong `data/` nên không vào Git.
- Lệnh nạp Client: `node server/importOAuthClient.js <connection_id> <ref> <file.json>`. Lệnh mặc định chỉ kiểm tra; thêm `--apply` để lưu. Lệnh không bao giờ in client secret. Lệnh từ chối connection NovaX và Client trùng với NovaX.
- Token lưu kèm `client_ref`, nên refresh luôn dùng đúng Client đã cấp token đó.
- Luồng OAuth:
  - `state` ngẫu nhiên, chỉ dùng một lần, hết hạn sau 10 phút, gắn với connection, Client, PKCE S256 và cookie httpOnly của trình duyệt.
  - Danh tính lấy từ `id_token` (kiểm tra aud, iss, exp, email_verified) và đối chiếu với Gmail profile.
  - Từ chối nếu sai email hoặc sai `sub`.
  - Refresh token được thử trước khi lưu.
- Cờ mặc định của connection mới đều TẮT: `monitoring`, `drive_upload_enabled`, `sheets_sync_enabled`, `historical_import`. Worker Sheets và upload Drive/Mockup đều tuân theo các cờ này.
- Hai thao tác "Tạm dừng đồng bộ" và "Ngắt kết nối" bắt buộc gõ lại đúng email. NovaX không thể bị ngắt từ trang này.
- Kiểm tra chỉ đọc trả về các trạng thái: Connected, Permission Missing, Scope Missing, API Disabled, Authentication Failed, Not Configured, Not Tested. Riêng thư mục Drive có sẵn mà scope `drive.file` không đọc được sẽ hiện "Giới hạn drive.file", không bị coi là thiếu quyền chia sẻ.
