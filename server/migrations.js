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
  }
];
