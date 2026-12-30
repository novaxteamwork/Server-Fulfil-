// GoogleConnectionManager: nhiều Google Account chạy song song (Gmail / Drive / Sheets độc lập theo connection).
// - Connection cũ (is_legacy = 1) dùng token sẵn có (settings.google_tokens) → NovaX không bị di chuyển token / cursor.
// - Mỗi connection mới có khoá token riêng (settings 'gc_tokens:<id>'), refresh độc lập, lỗi của connection này
//   không chặn connection khác.
// - Team chọn gmail_connection_id / drive_connection_id / sheets_connection_id độc lập; Account có thể ghi đè Gmail.
import crypto from 'node:crypto';
import { getSetting } from './db.js';
import { isConnected, tokens, gapi, LiveDrive, LEGACY_TOKEN_KEY } from './google.js';
import { DemoDrive } from './drive.js';
import { clientInfo } from './oauthClients.js';

const now = () => new Date().toISOString();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const err = (m, code) => Object.assign(new Error(m), { status: 400, code });
export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

const hasTable = db => { try { db.prepare('SELECT 1 FROM google_connections LIMIT 1').get(); return true; } catch { return false; } };

// Tạo bản ghi cho connection đang chạy (NovaX) nếu chưa có — chỉ GHI NHẬN, không đổi token/cursor/thời điểm kích hoạt.
export function ensureConnections(db) {
  if (!hasTable(db)) return;
  if (db.prepare('SELECT 1 FROM google_connections WHERE is_legacy = 1').get()) return;
  const cached = getSetting(db, 'google_email', null)?.email || '';
  const act = db.prepare('SELECT MIN(activation_time) a FROM accounts').get()?.a || now();
  const connected = !!getSetting(db, LEGACY_TOKEN_KEY, null)?.refresh_token;
  db.prepare(`INSERT INTO google_connections(id, display_name, expected_email, verified_email, token_key, scopes, oauth_status, monitoring, activation_at, is_legacy, sort, created_at, updated_at)
    VALUES ('legacy', ?, ?, ?, ?, ?, ?, 1, ?, 1, 0, ?, ?)`)
    .run(cached ? 'NovaX' : 'Google chính', cached, cached || null, LEGACY_TOKEN_KEY, getSetting(db, LEGACY_TOKEN_KEY, null)?.scope || null, connected ? 'connected' : 'not_connected', act, now(), now());
}

export const listConnections = db => (hasTable(db) ? db.prepare('SELECT * FROM google_connections ORDER BY sort, created_at').all() : []);
export const getConnection = (db, id) => (hasTable(db) && id ? db.prepare('SELECT * FROM google_connections WHERE id = ?').get(id) || null : null);
export const legacyConnection = db => (hasTable(db) ? db.prepare('SELECT * FROM google_connections WHERE is_legacy = 1 ORDER BY sort LIMIT 1').get() || null : null);
// cid dùng cho Google API: connection cũ → null (đi đúng đường token cũ)
export const apiCid = (db, id) => { if (!id) return null; const c = getConnection(db, id); return !c || c.is_legacy ? null : c.id; };

// Không trả token ra ngoài
export function publicConnection(db, c) {
  if (!c) return null;
  const { token_key, ...rest } = c; // eslint-disable-line no-unused-vars
  const tok = c.is_legacy ? tokens(db) : tokens(db, c.id); let check = null; try { check = c.check_result ? JSON.parse(c.check_result) : null; } catch { /* */ }
  const ref = c.is_legacy ? 'legacy' : c.oauth_client_ref || 'legacy'; const tokRef = tok?.refresh_token ? tok.client_ref || 'legacy' : null;
  return { ...rest, check_result: undefined, check, oauth_client: clientInfo(db, ref), token_client_ref: tokRef, token_client_mismatch: !!(tokRef && tokRef !== ref), granted_scopes: String(tok?.scope || '').split(/\s+/).filter(Boolean),
    has_token: isConnected(db, c.is_legacy ? null : c.id), sheets_scope: String((c.is_legacy ? tokens(db) : tokens(db, c.id))?.scope || '').split(/\s+/).includes(SHEETS_SCOPE) };
}

export function createConnection(db, { display_name, expected_email }) {
  const name = String(display_name || '').trim().slice(0, 60); const email = String(expected_email || '').trim().toLowerCase();
  if (!name) throw err('Thiếu tên hiển thị');
  if (!EMAIL_RE.test(email)) throw err('Email Google dự kiến không hợp lệ');
  if (db.prepare('SELECT 1 FROM google_connections WHERE lower(expected_email) = ? OR lower(verified_email) = ?').get(email, email)) throw err(`Đã có connection cho ${email}`);
  const id = 'gc_' + crypto.randomBytes(5).toString('hex');
  const sort = (db.prepare('SELECT MAX(sort) m FROM google_connections').get().m ?? 0) + 1;
  db.prepare(`INSERT INTO google_connections(id, display_name, expected_email, token_key, oauth_status, monitoring, sort, created_at, updated_at) VALUES (?,?,?,?, 'not_connected', 0, ?, ?, ?)`)
    .run(id, name, email, `gc_tokens:${id}`, sort, now(), now());
  return getConnection(db, id);
}

// Chỉ các trường quản trị; KHÔNG cho đổi token_key / is_legacy. Đổi email dự kiến chỉ khi chưa xác minh.
export function updateConnection(db, id, patch) {
  const c = getConnection(db, id); if (!c) throw err('Không tìm thấy connection');
  const p = {};
  if ('display_name' in patch) { p.display_name = String(patch.display_name || '').trim().slice(0, 60); if (!p.display_name) throw err('Thiếu tên hiển thị'); }
  if ('expected_email' in patch) { if (c.verified_email) throw err('Connection đã xác minh — không đổi email dự kiến'); p.expected_email = String(patch.expected_email || '').trim().toLowerCase(); if (!EMAIL_RE.test(p.expected_email)) throw err('Email không hợp lệ'); }
  if ('activation_at' in patch) { const t = patch.activation_at ? new Date(patch.activation_at) : null; if (patch.activation_at && isNaN(t)) throw err('Thời điểm không hợp lệ'); if (c.is_legacy && c.activation_at && patch.activation_at !== c.activation_at) throw err('Không đổi thời điểm kích hoạt của connection đang chạy'); p.activation_at = t ? t.toISOString() : null; }
  if ('drive_root_id' in patch) p.drive_root_id = patch.drive_root_id ? String(patch.drive_root_id).trim() : null;
  const keys = Object.keys(p); if (!keys.length) return c;
  db.prepare(`UPDATE google_connections SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map(k => p[k]), now(), id);
  return getConnection(db, id);
}

// Bật theo dõi Gmail: connection mới cần đã xác minh OAuth + có thời điểm bắt đầu (mặc định: lúc bật)
export function setMonitoring(db, id, on, { activation_at } = {}) {
  const c = getConnection(db, id); if (!c) throw err('Không tìm thấy connection');
  if (on) {
    if (!c.is_legacy && c.oauth_status !== 'connected') throw err('Chưa kết nối/xác minh OAuth cho connection này');
    const act = c.activation_at || (activation_at ? new Date(activation_at).toISOString() : now());
    // Bật nhận email = cho phép upload nhãn/mockup lên Drive của CHÍNH Account này (không thì đơn bị kẹt "Cần kiểm tra")
    db.prepare('UPDATE google_connections SET monitoring = 1, drive_upload_enabled = 1, activation_at = ?, last_error = NULL, updated_at = ? WHERE id = ?').run(act, now(), id);
  } else db.prepare('UPDATE google_connections SET monitoring = 0, updated_at = ? WHERE id = ?').run(now(), id);
  return getConnection(db, id);
}

// Gmail nhận đơn thực tế của Account: Account ghi đè > Team > connection cũ
export function effectiveGmail(db, account) {
  if (!account) return null;
  if (account.gmail_connection_id) return account.gmail_connection_id;
  const t = account.team_id ? db.prepare('SELECT gmail_connection_id FROM teams WHERE id = ?').get(account.team_id) : null;
  return t?.gmail_connection_id || legacyConnection(db)?.id || null;
}
export const sameConn = (db, a, b) => (a || legacyConnection(db)?.id || null) === (b || legacyConnection(db)?.id || null);

// ---------- Drive theo connection ----------
// Demo: mỗi connection có thư mục gốc giả lập riêng (__conn_<id>) để kiểm chứng không ghi chéo Drive.
class ScopedDemoDrive {
  constructor(db, cid) { this.base = new DemoDrive(db); this.cid = cid; this.root = null; }
  async rootId() { if (!this.root) this.root = await this.base.ensurePath([`__conn_${this.cid}`]); return this.root; }
  async ensurePath(parts, startId = null) { return this.base.ensurePath(parts, startId || await this.rootId()); }
  exists(...a) { return this.base.exists(...a); }
  findFile(...a) { return this.base.findFile ? this.base.findFile(...a) : null; }
  upload(...a) { return this.base.upload(...a); }
  download(...a) { return this.base.download(...a); }
}
const drives = new Map();
export function driveForConn(ctx, cid) {
  const c = getConnection(ctx.db, cid);
  if (!c || c.is_legacy) return ctx.drive;
  const k = `${ctx.mode}:${cid}`;
  if (!drives.has(k)) drives.set(k, ctx.mode === 'live' ? new LiveDrive(ctx.db, cid) : new ScopedDemoDrive(ctx.db, cid));
  return drives.get(k);
}
// Ngữ cảnh có Drive đúng của Team (dùng cho upload Label/Mockup)
// Drive của Team cho thao tác Admin (tạo thư mục) — luôn đúng Account của Team, kể cả khi upload đang tắt
export function teamDriveCtx(ctx, team) {
  const cid = team?.drive_connection_id; if (!cid) return ctx;
  const d = driveForConn(ctx, cid); return d === ctx.drive ? ctx : { ...ctx, drive: d, driveConnectionId: cid };
}
export function withTeamDrive(ctx, team) {
  const cid = team?.drive_connection_id; if (!cid) return ctx;
  const g = getConnection(ctx.db, cid); if (g && !g.is_legacy && !g.drive_upload_enabled) return { ...ctx, drive: null, driveConnectionId: cid, driveDisabled: true }; // Drive upload của Account này đang TẮT
  const d = driveForConn(ctx, cid); return d === ctx.drive ? ctx : { ...ctx, drive: d, driveConnectionId: cid };
}

// ---------- Kiểm tra API thực tế (CHỈ ĐỌC) ----------
// Không đánh dấu đã đọc, không đổi nhãn Gmail, không tạo/upload/di chuyển/chia sẻ Drive, không ghi Sheets.
export const CHECK = { connected: 'Connected', permission_missing: 'Permission Missing', scope_missing: 'Scope Missing', api_disabled: 'API Disabled', auth_failed: 'Authentication Failed', not_configured: 'Not Configured', not_tested: 'Not Tested', scope_limited: 'Giới hạn drive.file', error: 'Lỗi' };
export function classify(e) {
  const m = String(e?.message || e || ''); const st = e?.status;
  if (st === 401 || /chưa kết nối|Làm mới token|invalid_grant|unauthorized_client|invalid_client/i.test(m)) return 'auth_failed';
  if (st === 403 && /has not been used|is disabled|accessNotConfigured|SERVICE_DISABLED|API has not been/i.test(m)) return 'api_disabled';
  if (st === 403 && /insufficient.*scope|insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT|Request had insufficient/i.test(m)) return 'scope_missing';
  if (st === 403 || st === 404) return 'permission_missing';
  return 'error';
}
const S_GMAIL = 'https://www.googleapis.com/auth/gmail.readonly'; const S_DRIVE = 'https://www.googleapis.com/auth/drive.file';
export async function testConnection(ctx, id) {
  const { db, mode } = ctx; const c = getConnection(db, id); if (!c) throw err('Không tìm thấy connection');
  const at = now(); const items = []; const add = (api, name, status, detail = '') => { items.push({ api, name, status, label: CHECK[status] || status, detail }); return status; };
  const out = { at, email: null, gmail: 'not_tested', drive: 'not_tested', sheets: 'not_tested', items, errors: [] };
  const cid = c.is_legacy ? null : c.id;
  if (mode !== 'live') { out.gmail = out.drive = out.sheets = 'not_tested'; add('oauth', 'Chế độ Demo', 'not_tested', 'Không gọi Google thật'); }
  else if (!isConnected(db, cid)) { out.gmail = out.drive = out.sheets = 'not_configured'; add('oauth', 'OAuth', 'not_configured', 'Chưa có token — bấm Kết nối Google'); }
  else {
    const scope = String(tokens(db, cid)?.scope || '').split(/\s+/);
    const expected = (c.expected_email || c.verified_email || '').toLowerCase();
    // Gmail
    if (!scope.includes(S_GMAIL)) out.gmail = add('gmail', 'Gmail API', 'scope_missing', 'Thiếu quyền gmail.readonly');
    else try {
      const p = await gapi(db, 'https://gmail.googleapis.com/gmail/v1/users/me/profile', { cid }); out.email = String(p.emailAddress || '').toLowerCase();
      if (expected && out.email !== expected) out.gmail = add('gmail', 'Gmail Profile', 'auth_failed', `Token thuộc ${out.email}, không phải ${expected}`);
      else {
        out.gmail = add('gmail', 'Gmail Profile', 'connected', `${out.email} · ${p.messagesTotal ?? '?'} email`);
        try { // metadata 1 email Poshmark gần nhất (format=metadata: không đổi trạng thái đã đọc/nhãn)
          const l = await gapi(db, `https://gmail.googleapis.com/gmail/v1/users/me/messages?${new URLSearchParams({ q: 'from:poshmark.com newer_than:30d', maxResults: '1' })}`, { cid });
          if (l.messages?.length) { const m = await gapi(db, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${l.messages[0].id}?format=metadata&metadataHeaders=Subject&metadataHeaders=Date`, { cid }); add('gmail', 'Đọc metadata email Poshmark', 'connected', `Gần nhất: ${new Date(Number(m.internalDate)).toISOString().slice(0, 16).replace('T', ' ')} UTC`); }
          else add('gmail', 'Đọc metadata email Poshmark', 'connected', 'Truy cập được — chưa có email Poshmark trong 30 ngày');
        } catch (e) { add('gmail', 'Đọc metadata email Poshmark', classify(e), e.message); }
      }
    } catch (e) { out.gmail = add('gmail', 'Gmail Profile', classify(e), e.message); }
    // Drive
    if (!scope.includes(S_DRIVE)) out.drive = add('drive', 'Google Drive API', 'scope_missing', 'Thiếu quyền drive.file');
    else try {
      const a = await gapi(db, 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress),storageQuota', { cid });
      const de = String(a.user?.emailAddress || '').toLowerCase();
      out.drive = add('drive', 'Google Drive API', expected && de && de !== expected ? 'auth_failed' : 'connected', `Danh tính Drive: ${de || '?'}`); out.storage = a.storageQuota || null;
      if (c.is_legacy && !c.drive_root_id) add('drive', 'Thư mục Drive', 'connected', 'Dùng cấu hình thư mục Drive hiện tại của NovaX (giữ nguyên)');
      else if (c.drive_root_id) {
        try { const f = await gapi(db, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(c.drive_root_id)}?fields=id,name,mimeType,trashed,capabilities(canAddChildren)&supportsAllDrives=true`, { cid });
          add('drive', 'Thư mục quản lý Team', 'connected', `"${f.name}"${f.trashed ? ' (trong thùng rác!)' : ''} · ${f.capabilities?.canAddChildren ? 'có quyền thêm file' : 'KHÔNG có quyền thêm file'}`); }
        catch (e) { const k = classify(e); add('drive', 'Thư mục quản lý Team', k === 'permission_missing' ? 'scope_limited' : k, k === 'permission_missing' ? 'Không đọc được thư mục có sẵn: scope drive.file chỉ cho phép file/thư mục do ứng dụng tạo hoặc được chọn qua Google Picker. Đây là giới hạn OAuth scope, KHÔNG có nghĩa tài khoản thiếu quyền chia sẻ.' : e.message); }
      } else add('drive', 'Thư mục quản lý Team', 'not_configured', 'Chưa đặt Folder ID');
    } catch (e) { out.drive = add('drive', 'Google Drive API', classify(e), e.message); }
    // Sheets — chỉ file của chính connection này (không dùng Sheet NovaX để thử Central)
    if (!scope.includes(SHEETS_SCOPE)) out.sheets = add('sheets', 'Google Sheets API', 'scope_missing', 'Thiếu quyền spreadsheets');
    else {
      let files = db.prepare("SELECT name, sheet_spreadsheet_id id, sheet_name, sheet_gid FROM teams WHERE sheets_connection_id = ? AND sheet_spreadsheet_id IS NOT NULL AND status <> 'archived' ORDER BY name").all(c.id);
      if (c.is_legacy) { const { o27Settings } = await import('./o27/model.js'); const o = o27Settings(db, mode); const sid = o?.spreadsheet_id; if (sid) files = [{ name: 'NovaX (Order 2027)', id: sid, sheet_name: o.sheet_name || 'SAN PM', sheet_gid: o.gid ?? 0 }, ...files.filter(f => f.id !== sid)]; }
      if (!files.length) out.sheets = add('sheets', 'Google Sheets API', 'not_configured', 'Chưa có Spreadsheet nào gán cho connection này');
      const res = [];
      for (const f of files) {
        try {
          const m = await gapi(db, `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(f.id)}?fields=properties.title,sheets(properties(sheetId,title),protectedRanges(requestingUserCanEdit,warningOnly))`, { cid });
          const sh = m.sheets.find(x => x.properties.sheetId === Number(f.sheet_gid)) || m.sheets.find(x => x.properties.title.trim().toLowerCase() === String(f.sheet_name || 'SAN PM').toLowerCase());
          if (!sh) { res.push(add('sheets', `Sheet ${f.name}`, 'permission_missing', `"${m.properties.title}": không có tab ${f.sheet_name || 'SAN PM'}`)); continue; }
          const v = await gapi(db, `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(f.id)}/values/${encodeURIComponent(`'${sh.properties.title}'!A1:AM1`)}`, { cid });
          const { resolveColumns } = await import('./mt/sync.js'); const rc = resolveColumns(v.values?.[0] || []);
          const prot = (sh.protectedRanges || []).filter(p => !p.warningOnly); const edit = prot.some(p => p.requestingUserCanEdit === false) ? 'có vùng bảo vệ chặn tài khoản này' : 'quyền sửa: chưa xác định được nếu không ghi thử';
          res.push(add('sheets', `Sheet ${f.name}`, 'connected', `"${m.properties.title}" · tab ${sh.properties.title} · ${rc.exact ? '39 cột A:AM đúng mẫu' : `header lệch (${rc.missing.length} thiếu, ${rc.moved.length} dời)`} · ${edit}`));
        } catch (e) { res.push(add('sheets', `Sheet ${f.name}`, classify(e), e.message)); }
      }
      if (files.length) out.sheets = res.every(x => x === 'connected') ? 'connected' : res.find(x => x !== 'connected');
    }
  }
  out.errors = items.filter(x => !['connected', 'not_tested', 'scope_limited'].includes(x.status)).map(x => `${x.name}: ${x.label}${x.detail ? ' — ' + x.detail : ''}`);
  out.ok = mode === 'live' && !out.errors.length && out.gmail === 'connected';
  const oauth = out.gmail === 'auth_failed' || out.drive === 'auth_failed' ? 'error' : out.gmail === 'not_configured' ? 'not_connected' : c.oauth_status === 'error' && out.gmail === 'connected' ? 'connected' : c.oauth_status;
  db.prepare('UPDATE google_connections SET gmail_status = ?, drive_status = ?, sheets_status = ?, checked_at = ?, oauth_status = ?, check_result = ?, last_error = ?, updated_at = ? WHERE id = ?')
    .run(out.gmail, out.drive, out.sheets, at, mode === 'live' ? oauth : c.oauth_status, JSON.stringify({ at, items, storage: out.storage || null }), out.errors.join(' · ') || null, now(), id);
  return out;
}

// ---------- Thống kê cho trang Google Connections ----------
export function connectionStats(db, id, today) {
  const c = getConnection(db, id); const leg = legacyConnection(db);
  const isLeg = c?.is_legacy ? 1 : 0;
  const teams = db.prepare(`SELECT id, code, name FROM teams WHERE status <> 'archived' AND (gmail_connection_id = ? OR drive_connection_id = ? OR sheets_connection_id = ? OR (? = 1 AND gmail_connection_id IS NULL))`).all(id, id, id, isLeg);
  const accounts = db.prepare(`SELECT COUNT(*) n FROM accounts a LEFT JOIN teams t ON t.id = a.team_id WHERE a.archived_at IS NULL AND COALESCE(a.gmail_connection_id, t.gmail_connection_id, ?) = ?`).get(leg?.id || '', id).n;
  const ordersToday = db.prepare(`SELECT COUNT(*) n FROM orders WHERE deleted_at IS NULL AND date = ? AND COALESCE(gmail_connection_id, ?) = ?`).get(today, leg?.id || '', id).n;
  const inbox = db.prepare(`SELECT SUM(status IN ('error','partial')) failed, SUM(status = 'needs_review') review, MAX(created_at) last FROM inbound_labels WHERE COALESCE(gmail_connection_id, ?) = ?`).get(leg?.id || '', id);
  const pending = db.prepare(`SELECT COUNT(*) n FROM mockup_jobs j JOIN orders o ON o.id = j.order_id WHERE j.status = 'pending' AND COALESCE(o.gmail_connection_id, ?) = ?`).get(leg?.id || '', id).n;
  return { teams, accounts, ordersToday, failed: inbox.failed || 0, review: inbox.review || 0, lastInbound: inbox.last, pending };
}
