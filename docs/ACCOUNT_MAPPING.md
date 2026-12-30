# Account mapping & iCloud forwarding

## Thêm Account
**Accounts → Add Account**: Account Name (ghi vào cột E), Poshmark Username, email iCloud nguồn, Gmail forwarding alias, Team, Seller, thời điểm kích hoạt. Không cần Apple ID password.

## Cấu hình iCloud forwarding
Trên iCloud Mail của từng tài khoản: **Settings → Mail → Forwarding** → chuyển tiếp tới alias của Account, dạng `<gmail-tổng>+s001@gmail.com`. Alias gắn với Account ID cố định; giữ nguyên alias đang hoạt động.
Trạng thái Account phản ánh dữ liệu quan sát được: *Đã cấu hình / Đã nhận email / Chưa nhận email / Mapping lỗi / Tạm dừng* (không hiển thị "iCloud Online").

## Nhận diện Account
Theo thứ tự: alias trong Delivered-To / To / X-Original-To (chỉ khi alias phân biệt đúng một Account) → email iCloud nguồn trong forwarding metadata. Không chỉ dựa vào alias để xác thực nguồn. **Accounts → Test Account Mapping** cho biết một địa chỉ sẽ định tuyến tới Account/Seller/Team/nơi ghi nào.

## Chuyển Account sang Team khác
**Sửa Account → đổi Team (và Seller của Team mới)**. Hệ thống ghi lịch sử (Lịch sử Account), đơn đã nhận giữ Team cũ, đơn nhận sau mốc chuyển dùng Team mới. Đơn đang chờ không tự chuyển Team.
Chuyển cả Seller: **Sellers → Sửa / Chuyển Team** — các Account của Seller đi theo (có lịch sử).

## Import hàng loạt (CSV)
Mẫu: `account_name,icloud_email,gmail_alias,seller_code,team_code` (tải ở **Import CSV → Tải CSV mẫu**). Luôn có bước **Xem trước**: báo email/alias trùng, Team/Seller không tồn tại, Seller không thuộc Team, dữ liệu sai. Account đã có không bị ghi đè.

## Bulk Assign
Chọn nhiều Account → **Bulk Assign Team / Seller**.
