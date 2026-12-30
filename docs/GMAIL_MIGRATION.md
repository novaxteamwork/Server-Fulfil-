# Chuyển Gmail nhận đơn

Google Connections → **Chuyển Gmail nhận đơn**. Dùng khi cần chuyển Account / nhóm Account / cả Team sang Gmail khác.

1. Chọn phạm vi, Gmail mới, thời điểm hiệu lực (trống = ngay), tuỳ chọn chuyển Drive cho đơn **mới** (mặc định giữ Drive).
2. **Xem trước**: kiểm tra Gmail mới đã xác minh/đang theo dõi, Account có email iCloud, danh sách **iCloud Rule cần đổi**.
3. **Áp dụng** → lưu snapshot; nếu có thời điểm hiệu lực trong tương lai thì hẹn giờ.
4. Admin tự đổi iCloud Rule chuyển tiếp email sang Gmail mới (hệ thống không tự đổi).
5. **Rollback** bất kỳ lúc nào: khôi phục Gmail/Drive connection trước đó.

Quy tắc:
- Đơn cũ không bao giờ đổi (giữ snapshot Gmail/Drive/Sheets lúc nhận).
- Account NovaX bị chặn trừ khi gõ xác nhận `CHUYEN NOVAX`. **Hiện tại không chuyển NovaX.**
- Email đến Gmail cũ sau khi chuyển → Cần kiểm tra (không định tuyến sai).
