# Sao lưu & khôi phục

- DB SQLite chạy WAL → luôn sao lưu bằng **SQLite Backup API** (`node:sqlite backup()` hoặc `sqlite3 live.db ".backup 'file.db'"`), không copy file trực tiếp khi server đang chạy.
- Bản sao lưu nằm ở `data/backups/`. Script khởi tạo POD Central (`node server/bootstrapConnections.js --apply`) tự sao lưu trước khi ghi (`live-<thời gian>-truoc-pod-central.db`).
- Migration chỉ **thêm** bảng/cột (v7: `google_connections`, `team_connection_history`, `gmail_migrations`, cột connection/snapshot trên teams/accounts/orders/inbound_labels). Không drop, không xoá dữ liệu.

## Khôi phục
1. Dừng server (port 5178).
2. Giữ lại DB hiện tại: `mv data/live/live.db data/live/live.db.broken` (kèm `-wal`, `-shm`).
3. `cp data/backups/<bản-sao>.db data/live/live.db`
4. Khởi động lại: `npm start`. Token Google nằm trong DB nên được khôi phục theo bản sao lưu.

Không commit `data/`, file DB, token hay `config/order_2027_template*.json` lên Git.
