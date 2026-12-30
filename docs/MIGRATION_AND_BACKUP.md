# Migration & backup

## Migration v6 (additive)
Thêm bảng `teams`, `sellers`, `account_assignment_history`, `activity_logs`, `notifications`; thêm cột `accounts.team_id/seller_id/poshmark_username/archived_at` và `orders.team_id/seller_id/team_name_snapshot/seller_name_snapshot/destination_key/template_version` + index. Không xoá/đổi bảng hay dữ liệu cũ. Code cũ không đọc các cột mới → rollback bằng cách khôi phục backup.

Tận dụng bảng đã có thay vì tạo trùng: `o27_sync`/`sheet_sync` (sync records + hàng chờ bền vững), `o27_sync_log` (sync attempts), `inbound_labels` (gmail ingestion + processing errors), `label_versions` (shipping labels), `mockups`, `settings`.

## Chuyển dữ liệu cũ
**Teams → Migration Preview** hiển thị số Account, Seller, Team phát hiện, Order, đơn đã đồng bộ, Account chưa có Team / mapping không rõ, nơi ghi hiện tại. Đề xuất chỉ từ cột Team/Seller đã lưu của Account. Bấm **Áp dụng** để tạo Team/Seller, gán Account; đơn cũ chỉ được gắn Team khi Team của đơn khớp Team của Account nguồn. Không đổi trạng thái đồng bộ, không đẩy lại đơn lịch sử, không kích hoạt nơi ghi mới.

## Backup
Backup nhất quán bằng SQLite Backup API (an toàn với WAL), file quyền 600 trong `data/backups/`:
```bash
node --no-warnings -e "const s=require('node:sqlite');s.backup(new s.DatabaseSync('data/live/live.db'),'data/backups/live-'+Date.now()+'.db').then(()=>console.log('ok'))"
```

## Khôi phục
1. Dừng server (Ctrl+C hoặc `kill` tiến trình đang nghe cổng 5178).
2. Giữ lại bản hiện tại: `mv data/live/live.db data/live/live.db.broken` (và xoá `live.db-wal`, `live.db-shm` đi kèm).
3. `cp data/backups/<bản-backup>.db data/live/live.db`
4. Chạy lại `./start.sh`.
