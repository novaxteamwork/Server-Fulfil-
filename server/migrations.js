// Migration theo phiên bản. Không bao giờ sửa migration cũ; chỉ thêm mới.
export const MIGRATIONS = [
  {
    version: 1,
    sql: `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  source_email TEXT NOT NULL DEFAULT '',
  alias TEXT NOT NULL DEFAULT '',
  team TEXT NOT NULL DEFAULT '',
  seller TEXT NOT NULL DEFAULT '',
  acc_name TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  activation_time TEXT NOT NULL,
  last_received_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

-- Cột nghiệp vụ A:AH. Month (B), Mã đơn (H), Roi (N), Mockup (AD), Design (AE) là cột tính toán, không lưu.
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,       -- ID nội bộ bất biến
  uid TEXT NOT NULL UNIQUE,                   -- tham chiếu nội bộ duy nhất (dùng trong tên file khi trùng)
  stt INTEGER NOT NULL,                       -- A
  date TEXT,                                  -- C  (YYYY-MM-DD, theo múi giờ kinh doanh)
  team TEXT NOT NULL DEFAULT '',              -- D
  seller TEXT NOT NULL DEFAULT '',            -- E
  acc_name TEXT NOT NULL DEFAULT '',          -- F
  buyer_id TEXT NOT NULL DEFAULT '',          -- G
  type TEXT NOT NULL DEFAULT '',              -- I
  size TEXT NOT NULL DEFAULT '',              -- J
  color TEXT NOT NULL DEFAULT '',             -- K
  earning REAL,                               -- L
  cost REAL,                                  -- M
  qty INTEGER NOT NULL DEFAULT 1,             -- O
  status TEXT NOT NULL DEFAULT 'Chưa đi',     -- P
  label_url TEXT NOT NULL DEFAULT '',         -- Q
  ff TEXT NOT NULL DEFAULT '',                -- R
  design_mt TEXT NOT NULL DEFAULT '',         -- S
  design_ms TEXT NOT NULL DEFAULT '',         -- T
  mockup_mt TEXT NOT NULL DEFAULT '',         -- U
  mockup_ms TEXT NOT NULL DEFAULT '',         -- V
  sleeve_left TEXT NOT NULL DEFAULT '',       -- W
  sleeve_right TEXT NOT NULL DEFAULT '',      -- X
  reserved_y TEXT NOT NULL DEFAULT '',        -- Y (luôn trống)
  cross_front TEXT NOT NULL DEFAULT '',       -- Z
  cross_back TEXT NOT NULL DEFAULT '',        -- AA
  special_1 TEXT NOT NULL DEFAULT '',         -- AB
  hood TEXT NOT NULL DEFAULT '',              -- AC
  variant TEXT NOT NULL DEFAULT '',           -- AF
  note TEXT NOT NULL DEFAULT '',              -- AG
  tracking TEXT NOT NULL DEFAULT '',          -- AH (luôn là chuỗi)
  -- Trường kỹ thuật (ẩn khỏi giao diện)
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  marketplace_order_id TEXT,
  cost_manual INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX idx_orders_date ON orders(date);
CREATE INDEX idx_orders_mkt ON orders(marketplace_order_id);
CREATE INDEX idx_orders_tracking ON orders(tracking);

CREATE TABLE label_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  drive_file_id TEXT,
  drive_link TEXT,
  filename TEXT NOT NULL,
  pdf_hash TEXT NOT NULL,
  local_path TEXT,
  tracking TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  inbound_id INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE(order_id, version)
);
CREATE INDEX idx_lv_hash ON label_versions(pdf_hash);

CREATE TABLE inbound_labels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,                       -- gmail | demo | manual
  gmail_message_id TEXT,
  attachment_id TEXT,
  received_at TEXT NOT NULL,
  from_addr TEXT, to_addr TEXT, subject TEXT,
  account_id TEXT,
  filename TEXT,
  pdf_hash TEXT,
  status TEXT NOT NULL,                       -- processed | updated | duplicate | needs_review | error | ignored
  message TEXT,
  order_id INTEGER,
  extracted TEXT,
  local_path TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_inb_msg ON inbound_labels(gmail_message_id, attachment_id);
CREATE INDEX idx_inb_hash ON inbound_labels(pdf_hash);

-- File Drive mô phỏng (chỉ dùng trong Demo; Live dùng Google Drive thật)
CREATE TABLE drive_files (
  id TEXT PRIMARY KEY,
  parent_id TEXT,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  is_folder INTEGER NOT NULL DEFAULT 0,
  rel_path TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_drive_parent ON drive_files(parent_id, name);

-- Bộ nhớ đệm metadata ảnh Live (ảnh lưu trên đĩa)
CREATE TABLE thumb_cache (file_id TEXT PRIMARY KEY, mime TEXT, status INTEGER, fetched_at TEXT NOT NULL);
`
  },
  {
    version: 2,
    sql: `
-- Số lần tự thử lại khi lỗi mạng/Google tạm thời
ALTER TABLE inbound_labels ADD COLUMN retries INTEGER NOT NULL DEFAULT 0;
`
  },
  {
    version: 3,
    sql: `
-- ===== Module Order 2027 (chỉ THÊM bảng/cột, không đổi dữ liệu cũ) =====
-- Ngày bán thật (Order Date trong email Poshmark) và gợi ý sản phẩm trích từ email
ALTER TABLE orders ADD COLUMN sale_date TEXT;
ALTER TABLE orders ADD COLUMN item_hints TEXT;

-- Giá trị riêng của Order 2027 ở cấp đơn (NULL = lấy từ đơn/tài khoản)
CREATE TABLE o27_orders (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id),
  team TEXT, seller TEXT, sale_date TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

-- Dòng sản phẩm của một đơn (1 đơn có thể nhiều dòng trên SAN PM)
CREATE TABLE o27_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  pos INTEGER NOT NULL DEFAULT 1,
  loai_ao TEXT, size TEXT, so_mat TEXT, color TEXT, qty INTEGER, phi_phat_sinh REAL,
  trang_thai TEXT, cong_nghe TEXT, nha_in TEXT,
  design_mt TEXT, design_ms TEXT, mockup_mt TEXT, mockup_ms TEXT, image_mt TEXT, image_ms TEXT, variant TEXT,
  hint TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_o27_items_order ON o27_items(order_id);

-- Bản ghi đồng bộ: mỗi dòng sản phẩm ↔ một nơi ghi (spreadsheet + gid + module)
CREATE TABLE o27_sync (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  local_order_id INTEGER NOT NULL,
  local_order_item_id INTEGER NOT NULL,
  destination_spreadsheet_id TEXT NOT NULL,
  destination_worksheet_gid INTEGER NOT NULL,
  module_name TEXT NOT NULL DEFAULT 'ORDER_2027',
  destination_row_number INTEGER,
  synchronization_status TEXT NOT NULL,      -- pending | writing | verify | synced | error | duplicate | review
  completeness_status TEXT,
  synchronization_timestamp TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  verification_data TEXT,
  template_version TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(local_order_item_id, destination_spreadsheet_id, destination_worksheet_gid, module_name)
);
CREATE INDEX idx_o27_sync_order ON o27_sync(local_order_id);
CREATE INDEX idx_o27_sync_status ON o27_sync(synchronization_status, next_attempt_at);

-- Lịch sử đồng bộ (mỗi lần ghi/kiểm tra)
CREATE TABLE o27_sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, local_order_id INTEGER, action TEXT NOT NULL, ok INTEGER NOT NULL, message TEXT, rows TEXT
);
`
  }
  ,{
    version: 4,
    // Mockup MT: ảnh sản phẩm trong email Poshmark → Google Drive (POD MANAGEMENT/MOCKUPS/…) → cột AB của SAN PM. Chỉ THÊM bảng mới.
    sql: `
CREATE TABLE IF NOT EXISTS mockup_jobs (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  gmail_message_id TEXT,
  origin TEXT NOT NULL DEFAULT 'auto',          -- auto (đơn mới) | backfill (người dùng bấm "Bổ sung Mockup MT")
  status TEXT NOT NULL DEFAULT 'pending',       -- pending | done | partial | review | none | failed
  retries INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mockups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,                        -- tên sản phẩm + size (chuẩn hoá) — khớp dòng sản phẩm Order 2027
  item_id INTEGER,                               -- o27_items.id lúc gán
  position INTEGER NOT NULL DEFAULT 1,           -- thứ tự sản phẩm trong đơn (đặt tên _MT_01, _MT_02…)
  title TEXT, size TEXT,
  gmail_message_id TEXT,
  source_kind TEXT,                              -- remote | cid
  source_url TEXT,                               -- URL ảnh gốc trong email (KHÔNG ghi lên Google Sheets)
  mockup_front_hash TEXT,                        -- SHA-256 nội dung ảnh
  mime TEXT, width INTEGER, height INTEGER, bytes INTEGER,
  local_path TEXT,                               -- bản sao cục bộ (để hiện thumbnail), không lưu base64 trong DB
  mockup_front_drive_file_id TEXT,
  mockup_front_drive_url TEXT,
  mockup_front_filename TEXT,
  mockup_front_upload_status TEXT NOT NULL DEFAULT 'pending', -- pending | uploaded | failed | review
  mockup_front_uploaded_at TEXT,
  mockup_front_error TEXT,
  sheet_status TEXT NOT NULL DEFAULT '',         -- '' | written | seller_filled | review | error
  sheet_row INTEGER,
  sheet_error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(order_id, item_key)
);
CREATE INDEX IF NOT EXISTS idx_mockups_hash ON mockups(mockup_front_hash);
`
  }
  ,{
    version: 5,
    // Đồng bộ trang Order → Google Sheets "Poshmark US T12". Bảng RIÊNG theo module/nơi ghi, chỉ THÊM bảng mới.
    // Không dùng số dòng làm định danh: khoá = (module, đơn, spreadsheet, worksheet).
    sql: `
CREATE TABLE IF NOT EXISTS sheet_sync (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  module_name TEXT NOT NULL,                     -- ORDER_T12
  local_order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  local_order_item_id INTEGER,                   -- trang Order: một dòng/đơn → NULL
  destination_spreadsheet_id TEXT NOT NULL,
  destination_worksheet_gid INTEGER NOT NULL,
  destination_row_number INTEGER,                -- vị trí lúc ghi (chỉ tham khảo)
  status TEXT NOT NULL DEFAULT 'pending',        -- pending | writing | verify | synced | error | duplicate | review | label_updated
  origin TEXT NOT NULL DEFAULT 'manual',         -- manual | auto
  retry_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  synced_at TEXT,
  gmail_message_id TEXT, attachment_id TEXT, label_hash TEXT, drive_file_id TEXT,
  marketplace_order_id TEXT, tracking TEXT, acc_name TEXT, buyer_id TEXT,
  verification_data TEXT,                        -- JSON: ô đã ghi, dòng, ảnh chụp cột bảo vệ trước/sau
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(module_name, local_order_id, destination_spreadsheet_id, destination_worksheet_gid)
);
CREATE INDEX IF NOT EXISTS idx_sheet_sync_status ON sheet_sync(module_name, status, next_attempt_at);
CREATE TABLE IF NOT EXISTS sheet_sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  module_name TEXT NOT NULL, at TEXT NOT NULL, local_order_id INTEGER, action TEXT NOT NULL, ok INTEGER NOT NULL, message TEXT, rows TEXT
);
`
  },
  {
    version: 6,
    // Multi-Team: Team → Seller → Account → Order. CHỈ THÊM bảng/cột (không xoá, không đổi dữ liệu cũ).
    // Rollback: các cột mới đều cho phép NULL và không được code cũ đọc; xoá bảng mới là quay lại trạng thái v5.
    sql: `
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  leader TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#4f46e5',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',          -- active | inactive | archived
  intake_enabled INTEGER NOT NULL DEFAULT 1,      -- nhận đơn (tắt: vẫn lưu đơn, đánh dấu cần kiểm tra — không bỏ email)
  sync_enabled INTEGER NOT NULL DEFAULT 1,        -- tạm dừng đồng bộ: đơn vẫn lưu, nằm trong hàng chờ
  -- Google Sheets (template SAN PM dùng chung)
  sheet_spreadsheet_id TEXT, sheet_gid INTEGER, sheet_name TEXT NOT NULL DEFAULT 'SAN PM', sheet_team_value TEXT NOT NULL DEFAULT '',
  sheet_template TEXT,                            -- JSON mẫu đọc từ chính file của Team (dropdown riêng)
  sheet_check TEXT,                               -- JSON kết quả kiểm tra kết nối gần nhất
  auto_sync INTEGER NOT NULL DEFAULT 0, activation_at TEXT, confirmed_at TEXT, confirmed_dest TEXT,
  dest_active INTEGER NOT NULL DEFAULT 0,         -- 1 = Admin đã xác nhận nơi ghi; đơn của Team chỉ đi về đây
  paused TEXT, last_success TEXT, last_error TEXT,
  -- Google Drive
  drive_enabled INTEGER NOT NULL DEFAULT 0, drive_root_id TEXT, drive_label_id TEXT, drive_mockup_id TEXT,
  upload_label INTEGER NOT NULL DEFAULT 1, upload_mockup INTEGER NOT NULL DEFAULT 1,
  -- Nâng cao
  retry_max INTEGER NOT NULL DEFAULT 8, warn_pending_minutes INTEGER NOT NULL DEFAULT 30, notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_teams_dest ON teams(sheet_spreadsheet_id, sheet_gid) WHERE sheet_spreadsheet_id IS NOT NULL AND status <> 'archived';
CREATE TABLE IF NOT EXISTS sellers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  team_id INTEGER REFERENCES teams(id),
  contact_email TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',          -- active | archived
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT,
  UNIQUE(code)
);
CREATE INDEX IF NOT EXISTS idx_sellers_team ON sellers(team_id);
ALTER TABLE accounts ADD COLUMN team_id INTEGER REFERENCES teams(id);
ALTER TABLE accounts ADD COLUMN seller_id INTEGER REFERENCES sellers(id);
ALTER TABLE accounts ADD COLUMN poshmark_username TEXT NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN archived_at TEXT;
CREATE INDEX IF NOT EXISTS idx_accounts_team ON accounts(team_id);
CREATE TABLE IF NOT EXISTS account_assignment_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  from_team_id INTEGER, to_team_id INTEGER, from_seller_id INTEGER, to_seller_id INTEGER,
  effective_at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_aah_account ON account_assignment_history(account_id);
-- Snapshot trên đơn: Team/Seller tại thời điểm nhận đơn (đổi mapping sau này không đổi đơn cũ)
ALTER TABLE orders ADD COLUMN team_id INTEGER REFERENCES teams(id);
ALTER TABLE orders ADD COLUMN seller_id INTEGER REFERENCES sellers(id);
ALTER TABLE orders ADD COLUMN team_name_snapshot TEXT;
ALTER TABLE orders ADD COLUMN seller_name_snapshot TEXT;
ALTER TABLE orders ADD COLUMN destination_key TEXT;
ALTER TABLE orders ADD COLUMN template_version TEXT;
CREATE INDEX IF NOT EXISTS idx_orders_team_date ON orders(team_id, date);
CREATE INDEX IF NOT EXISTS idx_orders_date ON orders(date);
CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, action TEXT NOT NULL, team_id INTEGER, account_id TEXT, order_id INTEGER,
  result TEXT NOT NULL DEFAULT 'ok', error_code TEXT, details TEXT
);
CREATE INDEX IF NOT EXISTS idx_activity_at ON activity_logs(at);
CREATE INDEX IF NOT EXISTS idx_activity_team ON activity_logs(team_id, at);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,                       -- gộp cảnh báo cùng nguyên nhân (theo Team)
  level TEXT NOT NULL DEFAULT 'warn', title TEXT NOT NULL, message TEXT NOT NULL DEFAULT '',
  team_id INTEGER, link TEXT, count INTEGER NOT NULL DEFAULT 1,
  first_at TEXT NOT NULL, last_at TEXT NOT NULL, read_at TEXT, resolved_at TEXT
);
`
  }
  ,{
    version: 7,
    // Multi Google Connection (ADDITIVE). Không đổi/xoá dữ liệu cũ; NovaX giữ token cũ (settings.google_tokens).
    sql: `
CREATE TABLE IF NOT EXISTS google_connections (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  expected_email TEXT NOT NULL DEFAULT '',        -- email dự kiến (chặn chọn nhầm tài khoản khi OAuth)
  verified_email TEXT, google_sub TEXT,
  token_key TEXT NOT NULL,                        -- khoá lưu token riêng (không dùng chung token giữa 2 tài khoản)
  scopes TEXT, oauth_status TEXT NOT NULL DEFAULT 'not_connected',
  gmail_status TEXT, drive_status TEXT, sheets_status TEXT, checked_at TEXT,
  monitoring INTEGER NOT NULL DEFAULT 0, activation_at TEXT, gmail_cursor TEXT,
  last_sync TEXT, last_error TEXT, drive_root_id TEXT,
  is_legacy INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
ALTER TABLE teams ADD COLUMN gmail_connection_id TEXT;
ALTER TABLE teams ADD COLUMN drive_connection_id TEXT;
ALTER TABLE teams ADD COLUMN sheets_connection_id TEXT;
ALTER TABLE teams ADD COLUMN drive_folder_name TEXT;
ALTER TABLE teams ADD COLUMN mapping_note TEXT;
ALTER TABLE teams ADD COLUMN mapping_confirmed_at TEXT;
ALTER TABLE accounts ADD COLUMN gmail_connection_id TEXT;
ALTER TABLE accounts ADD COLUMN review_status TEXT;
ALTER TABLE accounts ADD COLUMN review_note TEXT;
ALTER TABLE orders ADD COLUMN gmail_connection_id TEXT;
ALTER TABLE orders ADD COLUMN drive_connection_id TEXT;
ALTER TABLE orders ADD COLUMN sheets_connection_id TEXT;
ALTER TABLE orders ADD COLUMN source_email TEXT;
ALTER TABLE orders ADD COLUMN gmail_message_id TEXT;
ALTER TABLE orders ADD COLUMN spreadsheet_id TEXT;
ALTER TABLE orders ADD COLUMN worksheet_gid INTEGER;
ALTER TABLE orders ADD COLUMN drive_folder_id TEXT;
ALTER TABLE inbound_labels ADD COLUMN gmail_connection_id TEXT;
CREATE INDEX IF NOT EXISTS idx_inbound_conn_msg ON inbound_labels(gmail_connection_id, gmail_message_id);
CREATE INDEX IF NOT EXISTS idx_orders_gmail_conn ON orders(gmail_connection_id);
CREATE TABLE IF NOT EXISTS team_connection_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, team_id INTEGER NOT NULL REFERENCES teams(id),
  field TEXT NOT NULL, from_value TEXT, to_value TEXT, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS gmail_migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, team_id INTEGER, account_ids TEXT NOT NULL,
  from_connection TEXT, to_connection TEXT NOT NULL, move_drive INTEGER NOT NULL DEFAULT 0, effective_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'applied', snapshot TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, rolled_back_at TEXT
);
`
  },
  {
    // v8: mỗi connection có OAuth Client riêng (Google Cloud Project khác nhau) + kết quả kiểm tra API + cờ xử lý độc lập. Chỉ THÊM cột.
    version: 8,
    sql: `
ALTER TABLE google_connections ADD COLUMN oauth_client_ref TEXT;
ALTER TABLE google_connections ADD COLUMN check_result TEXT;
ALTER TABLE google_connections ADD COLUMN drive_upload_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE google_connections ADD COLUMN sheets_sync_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE google_connections ADD COLUMN historical_import INTEGER NOT NULL DEFAULT 0;
UPDATE google_connections SET drive_upload_enabled = 1, sheets_sync_enabled = 1 WHERE is_legacy = 1;
`
  },
  {
    // v9: ghi nhận thư mục Drive của Team được tạo trên Google Account nào (chống dùng thư mục của Account khác)
    version: 9,
    sql: `ALTER TABLE teams ADD COLUMN drive_folder_connection_id TEXT;`
  }
];
