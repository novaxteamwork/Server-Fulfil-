// API Google Connections + scheduler Gmail (một worker cho mỗi Gmail đang bật theo dõi, tối đa MAX_GMAIL_WORKERS).
import { getSetting, setSetting } from './db.js';
import crypto from 'node:crypto';
import { authUrl, exchangeCode, isConnected, bindCookieName, STATE_TTL } from './google.js';
import * as C from './connections.js';
import { syncGmail, scanPreview, importSelected, isRunning } from './sync.js';
import { dateInTz, DEFAULT_TZ } from './logic.js';
import { quotaByConnection } from './o27/sheets.js';
import * as GM from './gmailMigration.js';
import { o27Settings, saveO27Settings } from './o27/model.js';
import { setAutoSync } from './mt/sync.js';

export const MAX_GMAIL_WORKERS = 2;
const now = () => new Date().toISOString();
const log = (db, action, details) => { try { db.prepare('INSERT INTO activity_logs(at, action, result, details) VALUES (?, ?, ?, ?)').run(now(), action, 'ok', JSON.stringify(details)); } catch { /* */ } };

export function mountConnections(app, ctx, wrap, REDIRECT) {
  const list = c => {
    C.ensureConnections(c.db);
    const today = dateInTz(new Date(), getSetting(c.db, 'timezone', DEFAULT_TZ));
    const q = quotaByConnection();
    return C.listConnections(c.db).map(x => ({ ...C.publicConnection(c.db, x), order_sync: orderSync(c, x), stats: C.connectionStats(c.db, x.id, today), running: isRunning(x.is_legacy ? null : x.id), quota: q[x.is_legacy ? 'legacy' : x.id] || null }));
  };
  app.get('/api/connections', wrap((req, res) => { const c = ctx(); res.json({ mode: c.mode, items: list(c), max_workers: MAX_GMAIL_WORKERS }); }));
  app.post('/api/connections', wrap((req, res) => {
    const c = ctx(); C.ensureConnections(c.db);
    const x = C.createConnection(c.db, req.body || {}); log(c.db, 'connection.create', { id: x.id, email: x.expected_email });
    res.json(C.publicConnection(c.db, x));
  }));
  app.patch('/api/connections/:id', wrap((req, res) => { const c = ctx(); res.json(C.publicConnection(c.db, C.updateConnection(c.db, req.params.id, req.body || {}))); }));
  app.post('/api/connections/:id/test', wrap(async (req, res) => { const c = ctx(); res.json(await C.testConnection(c, req.params.id)); }));
  app.post('/api/connections/:id/monitoring', wrap((req, res) => {
    const c = ctx(); const on = !!req.body?.on;
    if (on) { const active = C.listConnections(c.db).filter(x => x.monitoring && x.id !== req.params.id).length; if (active >= MAX_GMAIL_WORKERS) throw Object.assign(new Error(`Tối đa ${MAX_GMAIL_WORKERS} Gmail theo dõi cùng lúc`), { status: 400 }); }
    const x = C.setMonitoring(c.db, req.params.id, on, { activation_at: req.body?.activation_at });
    log(c.db, on ? 'connection.monitoring_start' : 'connection.monitoring_pause', { id: x.id, activation_at: x.activation_at });
    res.json(C.publicConnection(c.db, x));
  }));
  // Công tắc "Đồng bộ đơn hàng" của một Google Account:
  // - NovaX: tự động đồng bộ Order 2027 (cần đã xác nhận nơi ghi).
  // - Account khác: Auto Sync của các Team ghi Sheets bằng Account này — chỉ Team đã xác nhận nơi ghi; Team chưa sẵn sàng được bỏ qua và báo lại.
  app.post('/api/connections/:id/order-sync', wrap((req, res) => {
    const c = ctx(); const x = C.getConnection(c.db, req.params.id); if (!x) throw Object.assign(new Error('Không tìm thấy connection'), { status: 404 });
    const on = !!req.body?.on;
    if (x.is_legacy) {
      const cfg = o27Settings(c.db, c.mode);
      if (on && !(cfg.confirmed_at && cfg.confirmed_dest === `${cfg.spreadsheet_id}:${cfg.gid}`)) throw new Error('Order 2027 (NovaX) chưa xác nhận nơi ghi — vào NovaX · Order 2027 → Cấu hình');
      saveO27Settings(c.db, c.mode, { auto_sync: on, ...(on && !cfg.activation_at ? { activation_at: now() } : {}) });
      log(c.db, 'connection.order_sync', { id: x.id, on });
      return res.json({ ...orderSync(c, C.getConnection(c.db, x.id)), changed: 1, skipped: [] });
    }
    const teams = c.db.prepare("SELECT * FROM teams WHERE sheets_connection_id = ? AND status <> 'archived' ORDER BY name").all(x.id);
    const skipped = []; let changed = 0;
    for (const t of teams) {
      if (on && !t.dest_active) { skipped.push(t.name); continue; }
      if (!!t.auto_sync !== on) { setAutoSync(c.db, t.id, on); changed++; }
    }
    if (on && !changed && skipped.length === teams.length) throw new Error(`Chưa Team nào xác nhận nơi ghi (${teams.length} Team) — Test Connection và Xác nhận nơi ghi ở trang đơn của từng Team trước`);
    c.db.prepare('UPDATE google_connections SET sheets_sync_enabled = ?, updated_at = ? WHERE id = ?').run(on ? 1 : 0, now(), x.id);
    log(c.db, 'connection.order_sync', { id: x.id, on, changed, skipped });
    res.json({ ...orderSync(c, x), changed, skipped });
  }));
  // Tạm dừng toàn bộ xử lý của MỘT Google Account (nhận email + Drive + Sheets). Bắt buộc gõ đúng email bị tác động.
  app.post('/api/connections/:id/pause', wrap((req, res) => {
    const c = ctx(); const x = C.getConnection(c.db, req.params.id); if (!x) throw Object.assign(new Error('Không tìm thấy connection'), { status: 404 });
    const email = (x.verified_email || x.expected_email || '').toLowerCase();
    if (String(req.body?.confirm_email || '').trim().toLowerCase() !== email) throw new Error(`Gõ đúng email ${email} để xác nhận tạm dừng`);
    c.db.prepare('UPDATE google_connections SET monitoring = 0, drive_upload_enabled = 0, sheets_sync_enabled = 0, updated_at = ? WHERE id = ?').run(now(), x.id);
    if (x.is_legacy) saveO27Settings(c.db, c.mode, { auto_sync: false });
    else for (const t of c.db.prepare('SELECT id FROM teams WHERE sheets_connection_id = ? AND auto_sync = 1').all(x.id)) setAutoSync(c.db, t.id, false);
    log(c.db, 'connection.pause', { id: x.id, email });
    res.json({ ok: true });
  }));
  app.post('/api/connections/:id/sync', wrap(async (req, res) => {
    const c = ctx(); const x = C.getConnection(c.db, req.params.id); if (!x) throw Object.assign(new Error('Không tìm thấy connection'), { status: 404 });
    if (!x.monitoring) throw new Error('Gmail này đang tạm dừng theo dõi — bấm Start Monitoring trước');
    res.json(await syncGmail(c, x.id));
  }));
  app.post('/api/connections/:id/scan-preview', wrap(async (req, res) => { const c = ctx(); res.json(await scanPreview(c, req.params.id, req.body || {})); }));
  app.post('/api/connections/:id/import', wrap(async (req, res) => {
    const c = ctx(); const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    if (!ids.length) throw new Error('Chưa chọn email');
    const r = await importSelected(c, req.params.id, ids); log(c.db, 'connection.import_selected', { id: req.params.id, count: ids.length });
    res.json({ results: r });
  }));
  app.post('/api/connections/:id/disconnect', wrap((req, res) => {
    const c = ctx(); const x = C.getConnection(c.db, req.params.id); if (!x) throw new Error('Không tìm thấy connection');
    if (x.is_legacy) throw new Error('Không ngắt kết nối Gmail đang vận hành (NovaX) từ đây');
    if (String(req.body?.confirm_email || '').trim().toLowerCase() !== (x.verified_email || x.expected_email || '').toLowerCase()) throw new Error(`Gõ đúng email ${x.verified_email || x.expected_email} để xác nhận ngắt kết nối`);
    setSetting(c.db, x.token_key, null);
    c.db.prepare("UPDATE google_connections SET oauth_status = 'not_connected', monitoring = 0, drive_upload_enabled = 0, sheets_sync_enabled = 0, gmail_status = NULL, drive_status = NULL, sheets_status = NULL, updated_at = ? WHERE id = ?").run(now(), x.id);
    log(c.db, 'connection.disconnect', { id: x.id }); res.json({ ok: true });
  }));
  // Chuyển Gmail nhận đơn (xem trước → áp dụng/hẹn giờ → rollback)
  app.post('/api/gmail-migrations/preview', wrap((req, res) => res.json(GM.previewMigration(ctx().db, req.body || {}))));
  app.post('/api/gmail-migrations', wrap((req, res) => res.json(GM.applyMigration(ctx().db, req.body || {}))));
  app.post('/api/gmail-migrations/:id/rollback', wrap((req, res) => res.json(GM.rollbackMigration(ctx().db, req.params.id))));
  app.get('/api/gmail-migrations', wrap((req, res) => res.json(GM.listMigrations(ctx().db))));
  // Setup Wizard: trạng thái từng bước (CHỈ ĐỌC)
  app.get('/api/setup/status', wrap((req, res) => res.json(setupStatus(ctx()))));
  // OAuth riêng cho từng connection
  app.get('/api/connections/:id/auth', wrap((req, res) => {
    const c = ctx(); if (c.mode !== 'live') throw new Error('Chỉ dùng trong chế độ Live');
    const x = C.getConnection(c.db, req.params.id); if (!x) throw new Error('Không tìm thấy connection');
    res.redirect(startOAuth(c.db, res, REDIRECT, x.is_legacy ? null : x.id));
  }));
}

// OAuth callback dùng chung: state xác định connection; email sai → không lưu token, báo lỗi rõ ràng
// Bắt đầu OAuth: state ngẫu nhiên + cookie httpOnly ràng buộc trình duyệt (mỗi luồng một cookie riêng → hai luồng song song không lẫn nhau)
export function startOAuth(db, res, REDIRECT, cid) {
  const bind = crypto.randomBytes(24).toString('hex');
  const url = authUrl(db, REDIRECT, cid, { bind });
  const state = new URL(url).searchParams.get('state');
  res.cookie(bindCookieName(state), bind, { httpOnly: true, sameSite: 'lax', path: '/oauth', maxAge: STATE_TTL });
  console.log(`[oauth] Bắt đầu kết nối: ${cid || 'legacy (NovaX)'} · xin cấp quyền lại: ${new URL(url).searchParams.get('prompt')?.includes('consent') ? 'có' : 'không'}`);
  return url;
}
const cookieOf = (req, name) => { for (const part of String(req.headers.cookie || '').split(';')) { const [k, ...v] = part.trim().split('='); if (k === name) return decodeURIComponent(v.join('=')); } return null; };

export async function oauthCallback(db, req, res, REDIRECT) {
  const state = String(req.query.state || '');
  if (state) res.clearCookie(bindCookieName(state), { path: '/oauth' });
  if (req.query.error) { console.log(`[oauth] Google trả lỗi: ${String(req.query.error).slice(0, 80)}`); return res.redirect(`/google-connections?google=error&msg=${encodeURIComponent(req.query.error === 'access_denied' ? 'Bạn đã huỷ hoặc từ chối cấp quyền' : String(req.query.error))}`); }
  try {
    const r = await exchangeCode(db, String(req.query.code || ''), state, REDIRECT, { bind: cookieOf(req, bindCookieName(state)) });
    console.log(`[oauth] Kết nối thành công: ${r?.cid || 'legacy'} · ${r?.email || ''} · ${(r?.scopes || []).length} quyền`);
    res.redirect(r?.cid ? `/google-connections?google=connected&cid=${encodeURIComponent(r.cid)}` : '/settings?google=connected');
  } catch (e) {
    console.log(`[oauth] Kết nối thất bại (${e.code || 'lỗi'}): ${String(e.message || e).slice(0, 200)}`);
    const msg = encodeURIComponent(String(e.message || e).slice(0, 300));
    res.redirect(`/google-connections?google=${e.code === 'EMAIL_MISMATCH' ? 'mismatch' : 'error'}&msg=${msg}`);
  }
}

function orderSync(c, x) {
  if (x.is_legacy) { const cfg = o27Settings(c.db, c.mode); return { on: !!cfg.auto_sync, label: 'Order 2027 (NovaX)', teams: null }; }
  const r = c.db.prepare("SELECT COUNT(*) total, SUM(dest_active) ready, SUM(auto_sync) on_ FROM teams WHERE sheets_connection_id = ? AND status <> 'archived'").get(x.id);
  return { on: (r.on_ || 0) > 0, label: `${r.on_ || 0}/${r.total} Team đang tự động đồng bộ`, teams: { total: r.total, ready: r.ready || 0, on: r.on_ || 0 } };
}

export function setupStatus(c) {
  const { db } = c; C.ensureConnections(c.db);
  const conns = C.listConnections(db); const leg = conns.find(x => x.is_legacy); const others = conns.filter(x => !x.is_legacy);
  const teams = db.prepare("SELECT * FROM teams WHERE status <> 'archived'").all(); const newTeams = teams.filter(t => t.code !== 'NOVAX');
  const accounts = db.prepare('SELECT COUNT(*) n, SUM(review_status = \'needs_review\') r FROM accounts WHERE archived_at IS NULL').get();
  const chk = t => { try { return JSON.parse(t.sheet_check || 'null'); } catch { return null; } };
  const s = (key, title, ok, detail, link, warn = false) => ({ key, title, ok: !!ok, warn, detail, link });
  return { steps: [
    s('backup', 'Sao lưu dữ liệu', true, 'Sao lưu tự động bằng SQLite Backup API trước mỗi migration (data/backups)', '/settings'),
    s('novax', 'Xác minh Gmail NovaX hiện tại', leg?.oauth_status === 'connected', leg ? `${leg.verified_email || leg.expected_email || '—'} · ${leg.oauth_status}` : 'Chưa có', '/google-connections'),
    s('add', 'Thêm Google Account mới', others.length > 0, others.map(x => `${x.display_name} (${x.expected_email})`).join(', ') || 'Chưa có', '/google-connections'),
    s('oauth', 'Kết nối OAuth Gmail mới', others.some(x => x.oauth_status === 'connected'), others.map(x => `${x.display_name}: ${x.oauth_status}`).join(', ') || '—', '/google-connections'),
    s('teams', 'Tạo / kiểm tra Team', newTeams.length > 0, `${teams.length} Team`, '/teams'),
    s('conn', 'Gán Gmail / Drive / Sheets connection cho Team', newTeams.every(t => t.gmail_connection_id && t.sheets_connection_id), `${newTeams.filter(t => t.gmail_connection_id).length}/${newTeams.length} Team đã gán`, '/teams'),
    s('import', 'Import Account CSV', accounts.n > 0, `${accounts.n} Account · ${accounts.r || 0} cần kiểm tra`, '/import-csv', !!accounts.r),
    s('sheets', 'Kiểm tra Google Sheets từng Team', newTeams.every(t => chk(t)?.ok), `${newTeams.filter(t => chk(t)?.ok).length}/${newTeams.length} Team đạt`, '/teams'),
    s('mapping', 'Xác nhận mapping đặc biệt', newTeams.every(t => !t.mapping_note || t.mapping_confirmed_at), newTeams.filter(t => t.mapping_note && !t.mapping_confirmed_at).map(t => t.code).join(', ') || 'Không còn', '/teams'),
    s('drive', 'Tạo / kiểm tra thư mục Drive', newTeams.every(t => t.drive_enabled && t.drive_root_id), `${newTeams.filter(t => t.drive_enabled && t.drive_root_id).length}/${newTeams.length} Team`, '/integrations/drive'),
    s('monitor', 'Bật theo dõi Gmail mới (từ thời điểm kích hoạt)', others.some(x => x.monitoring), others.map(x => `${x.display_name}: ${x.monitoring ? 'đang theo dõi từ ' + x.activation_at : 'tạm dừng'}`).join(', ') || '—', '/google-connections'),
    s('activate', 'Xác nhận nơi ghi & bật Auto Sync từng Team', newTeams.every(t => t.dest_active), `${newTeams.filter(t => t.dest_active).length}/${newTeams.length} Team đã kích hoạt`, '/teams'),
  ] };
}

// Scheduler: mỗi Gmail đang bật theo dõi chạy độc lập; lỗi của một Gmail không chặn Gmail khác
export function startGmailScheduler(ctx) {
  const last = new Map();
  setInterval(async () => {
    let c; try { c = ctx(); } catch { return; }
    if (c.mode !== 'live') return;
    C.ensureConnections(c.db); GM.applyDueMigrations(c.db);
    const every = getSetting(c.db, 'poll_minutes', 5) * 60000;
    const conns = C.listConnections(c.db).filter(x => x.monitoring).slice(0, MAX_GMAIL_WORKERS);
    await Promise.all(conns.map(async x => {
      const key = x.id; if (Date.now() - (last.get(key) || 0) < every) return;
      if (!isConnected(c.db, x.is_legacy ? null : x.id)) return;
      last.set(key, Date.now());
      try { const r = await syncGmail(c, x.is_legacy ? null : x.id); console.log(`[auto-sync ${x.display_name}]`, r.message); }
      catch (e) { console.error(`[auto-sync ${x.display_name}]`, e.message); }
    }));
  }, 30000).unref();
}
