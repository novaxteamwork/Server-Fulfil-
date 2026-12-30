// API Multi-Team (/api/mt/*). Mọi API thay đổi dữ liệu đi qua lớp bảo vệ chung của server (x-pod-client + Origin + Host).
import { getSetting, setSetting } from '../db.js';
import { DEFAULT_TZ } from '../logic.js';
import { isConnected, accountEmail } from '../google.js';
import { quotaUsage, setSheetsQuota, hasSheetsScope } from '../o27/sheets.js';
import { o27Settings } from '../o27/model.js';
import { syncCooldown } from '../o27/engine.js';
import * as S from './service.js';
import * as Y from './sync.js';
import * as I from '../importAccounts.js';
import { ensureTeamFolders } from './drive.js';
import { teamDriveCtx } from '../connections.js';
import { overview, teamPerformance, rangeOf, teamWhere, SYNC_EXPR, attention, todayIn, ORDER_KEY, ORDER_DATE } from './stats.js';

const now = () => new Date().toISOString();
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; // chống formula injection khi mở bằng Excel/Sheets
const toCsv = (head, rows) => '﻿' + [head.join(','), ...rows.map(r => r.map(csvCell).join(','))].join('\n');
const SYNC_VI = { none: 'Chưa đồng bộ', pending: 'Đang chờ', synced: 'Đã đồng bộ', error: 'Lỗi', review: 'Cần kiểm tra' };

// Mô tả lỗi tiếng Việt + cách khắc phục (không lộ token)
export function explain(msg = '') {
  const m = String(msg);
  if (/403|quyền/i.test(m)) return { code: '403', fix: 'Mở Google Sheet → Share → thêm Google Account đang kết nối với quyền Editor, rồi bấm "Tiếp tục" ở Team.' };
  if (/404|Không tìm thấy bảng/i.test(m)) return { code: '404', fix: 'Kiểm tra lại Spreadsheet URL/GID của Team (file bị xoá hoặc đổi).' };
  if (/429|giới hạn tốc độ/i.test(m)) return { code: '429', fix: 'Tự thử lại sau khi hết giới hạn quota — không cần làm gì.' };
  if (/token|Phiên Google|Chưa kết nối Google|401/i.test(m)) return { code: '401', fix: 'Kết nối lại Google trong Settings (Gmail tổng).' };
  if (/tiêu đề|worksheet|Cấu trúc/i.test(m)) return { code: 'SCHEMA', fix: 'Tiêu đề SAN PM thay đổi — kiểm tra file, bấm Test Connection rồi Tiếp tục.' };
  if (/Trùng|trùng/i.test(m)) return { code: 'DUPLICATE', fix: 'Đơn có thể đã có trên Sheet — kiểm tra dòng trùng rồi đánh dấu đã xử lý.' };
  if (/phân Team|Team khác/i.test(m)) return { code: 'ROUTING', fix: 'Gán Team cho Account (trang Accounts) rồi thử lại.' };
  if (/bảo vệ|protected/i.test(m)) return { code: 'PROTECTED', fix: 'Vùng được bảo vệ — chủ file cần cấp quyền sửa vùng này cho Google Account đang kết nối.' };
  if (/Mất phản hồi|xác minh/i.test(m)) return { code: 'UNCERTAIN', fix: 'Hệ thống sẽ đọc lại Sheet để xác minh trước khi ghi lại — không tạo dòng trùng.' };
  return { code: 'ERR', fix: 'Xem chi tiết, sửa dữ liệu đơn nếu cần rồi bấm Thử lại.' };
}

export function mountMT(app, ctx, wrap) {
  const C = () => { const c = ctx(); c.tz = getSetting(c.db, 'timezone', DEFAULT_TZ); return c; };
  const ids = b => (b || []).map(Number).filter(Boolean);

  // ---------- Trạng thái hệ thống / top nav ----------
  app.get('/api/mt/status', wrap(async (req, res) => {
    const c = C(); const live = c.mode === 'live';
    let email = null; if (live && isConnected(c.db)) { try { email = await accountEmail(c.db); } catch { email = null; } }
    const unread = c.db.prepare('SELECT COUNT(*) n FROM notifications WHERE resolved_at IS NULL AND read_at IS NULL').get().n;
    res.json({ mode: c.mode, google: { connected: live ? isConnected(c.db) : null, email, sheets_scope: live ? hasSheetsScope(c.db) : null },
      quota: quotaUsage(), cooldownUntil: syncCooldown.until > Date.now() ? new Date(syncCooldown.until).toISOString() : null,
      last_gmail_sync: getSetting(c.db, 'last_sync', null), unread, teams: c.db.prepare("SELECT id, code, name, color FROM teams WHERE status <> 'archived' ORDER BY code").all(), connections: (() => { try { return c.db.prepare('SELECT id, display_name, COALESCE(verified_email, expected_email) email, oauth_status, monitoring, is_legacy FROM google_connections ORDER BY sort').all(); } catch { return []; } })(), tz: c.tz, today: todayIn(c.tz) });
  }));
  app.get('/api/mt/overview', wrap((req, res) => { const c = C(); res.json(overview(c.db, { team: req.query.team, gmail: req.query.gmail, preset: req.query.range, from: req.query.from, to: req.query.to, tz: c.tz })); }));
  app.get('/api/mt/search', wrap((req, res) => {
    const c = C(); const q = String(req.query.q || '').trim(); if (q.length < 2) return res.json({ orders: [], accounts: [], teams: [], sellers: [] });
    const like = `%${q}%`;
    res.json({ orders: c.db.prepare("SELECT id, stt, tracking, buyer_id, acc_name, date FROM orders WHERE deleted_at IS NULL AND (tracking LIKE ? OR buyer_id LIKE ? OR marketplace_order_id LIKE ? OR acc_name LIKE ?) ORDER BY id DESC LIMIT 8").all(like, like, like, like),
      accounts: c.db.prepare('SELECT id, acc_name FROM accounts WHERE acc_name LIKE ? OR alias LIKE ? OR source_email LIKE ? LIMIT 6').all(like, like, like),
      teams: c.db.prepare('SELECT id, code, name FROM teams WHERE code LIKE ? OR name LIKE ? LIMIT 5').all(like, like),
      sellers: c.db.prepare('SELECT id, code, name FROM sellers WHERE code LIKE ? OR name LIKE ? LIMIT 5').all(like, like) });
  }));

  // ---------- Teams ----------
  const teamOut = (db, t) => { const { sheet_template, ...rest } = t; return { ...rest, sheet_check: t.sheet_check ? JSON.parse(t.sheet_check) : null, has_template: !!sheet_template,
    sheet_url: t.sheet_spreadsheet_id ? `https://docs.google.com/spreadsheets/d/${t.sheet_spreadsheet_id}/edit#gid=${t.sheet_gid ?? 0}` : null,
    drive_url: t.drive_root_id ? `https://drive.google.com/drive/folders/${t.drive_root_id}` : null }; };
  app.get('/api/mt/teams', wrap((req, res) => {
    const c = C(); const r = rangeOf('this_month', { tz: c.tz }); const today = todayIn(c.tz);
    const perf = new Map(teamPerformance(c.db, r, 'all').map(p => [p.id, p]));
    res.json(S.listTeams(c.db, { includeArchived: req.query.archived === '1' }).map(t => {
      const p = perf.get(t.id) || {};
      const q = (st) => c.db.prepare(`SELECT COUNT(DISTINCT s.local_order_id) n FROM o27_sync s JOIN orders o ON o.id = s.local_order_id WHERE o.team_id = ? AND s.synchronization_status IN (${st.map(() => '?').join(',')})`).get(t.id, ...st).n;
      return { ...teamOut(c.db, t), sellers: p.sellers ?? 0, accounts: p.accounts ?? 0, orders_month: p.orders ?? 0, earning_month: p.earning ?? null,
        orders_today: c.db.prepare('SELECT COUNT(*) n FROM orders WHERE team_id = ? AND date = ? AND deleted_at IS NULL').get(t.id, today).n,
        earning_total: c.db.prepare('SELECT ROUND(SUM(earning), 2) e FROM orders WHERE team_id = ? AND deleted_at IS NULL').get(t.id).e,
        pending_jobs: q(['pending', 'writing', 'verify']), failed_jobs: q(['error']) };
    }));
  }));
  app.post('/api/mt/teams', wrap((req, res) => res.json(teamOut(null, S.createTeam(C().db, req.body)))));
  app.patch('/api/mt/teams/:id', wrap((req, res) => res.json(teamOut(null, S.updateTeam(C().db, req.params.id, req.body)))));
  app.post('/api/mt/teams/:id/archive', wrap((req, res) => res.json(teamOut(null, S.archiveTeam(C().db, req.params.id)))));
  app.post('/api/mt/teams/:id/test', wrap(async (req, res) => res.json(await Y.testConnection(C(), Number(req.params.id)))));
  app.post('/api/mt/teams/:id/confirm', wrap((req, res) => { const c = C(); res.json(teamOut(null, Y.confirmDestination(c.db, req.params.id, c.mode))); }));
  app.post('/api/mt/teams/:id/confirm-mapping', wrap((req, res) => res.json(teamOut(null, Y.confirmMapping(C().db, req.params.id)))));
  app.get('/api/mt/teams/:id/connection-history', wrap((req, res) => res.json(C().db.prepare('SELECT * FROM team_connection_history WHERE team_id = ? ORDER BY id DESC LIMIT 100').all(Number(req.params.id)))));
  app.post('/api/mt/teams/:id/auto-sync', wrap((req, res) => res.json(teamOut(null, Y.setAutoSync(C().db, req.params.id, !!req.body.on)))));
  app.post('/api/mt/teams/:id/resume', wrap((req, res) => {
    const c = C(); const t = S.getTeam(c.db, req.params.id); if (!t) throw new Error('Không tìm thấy Team');
    c.db.prepare('UPDATE teams SET paused = NULL, sync_enabled = 1, intake_enabled = 1, updated_at = ? WHERE id = ?').run(now(), t.id);
    if (t.sheet_spreadsheet_id) c.db.prepare("UPDATE o27_sync SET next_attempt_at = ? WHERE destination_spreadsheet_id = ? AND destination_worksheet_gid = ? AND synchronization_status = 'pending'").run(now(), t.sheet_spreadsheet_id, t.sheet_gid); // thử lại ngay đơn đang chờ
    S.resolveNotification(c.db, `team-paused:${t.id}`); S.activity(c.db, 'team.resume', { team_id: t.id }); res.json({ ok: true });
  }));
  app.post('/api/mt/teams/:id/retry-failed', wrap((req, res) => res.json({ queued: Y.retryTeam(C(), Number(req.params.id), ids(req.body.orderIds)) })));
  app.post('/api/mt/teams/:id/preview', wrap(async (req, res) => {
    const r = await Y.previewTeam(C(), Number(req.params.id), ids(req.body.orderIds));
    res.json({ destination: r.destination, plans: (r.plans || []).map(p => ({ orderId: p.orderId, stt: p.stt, blocking: p.blocking, warnings: p.warnings, items: (p.items || []).map(i => ({ row: i.row, cells: (i.cells || []).map(c => ({ letter: c.letter, category: c.category, value: c.value ?? null, reason: c.reason || null })) })) })) });
  }));
  app.post('/api/mt/teams/:id/sync', wrap((req, res) => res.json({ queued: Y.queueTeamOrders(C(), Number(req.params.id), ids(req.body.orderIds)) })));
  app.post('/api/mt/teams/:id/drive-folders', wrap(async (req, res) => {
    if (!req.body.confirm) throw new Error('Cần xác nhận tạo thư mục trên Google Drive');
    const c = C(); const t = S.getTeam(c.db, req.params.id); if (!t) throw new Error('Không tìm thấy Team');
    res.json(await ensureTeamFolders(teamDriveCtx(c, t), t)); // tạo trên Drive của ĐÚNG Google Account của Team
  }));
  app.get('/api/mt/teams/:id', wrap((req, res) => {
    const c = C(); const t = S.getTeam(c.db, req.params.id); if (!t) return res.status(404).json({ error: 'Không tìm thấy Team' });
    const r = rangeOf(req.query.range, { from: req.query.from, to: req.query.to, tz: c.tz });
    const sellers = c.db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM accounts a WHERE a.seller_id = s.id AND a.archived_at IS NULL) accounts,
      (SELECT COUNT(DISTINCT ${ORDER_KEY}) FROM orders o WHERE o.seller_id = s.id AND o.deleted_at IS NULL AND ${ORDER_DATE} BETWEEN ? AND ?) orders,
      (SELECT ROUND(SUM(o.earning), 2) FROM orders o WHERE o.seller_id = s.id AND o.deleted_at IS NULL AND ${ORDER_DATE} BETWEEN ? AND ?) earning
      FROM sellers s WHERE s.team_id = ? AND s.status <> 'archived' ORDER BY orders DESC`).all(r.from, r.to, r.from, r.to, t.id).map(s => {
      const st = Object.fromEntries(c.db.prepare(`SELECT st, COUNT(*) n FROM (SELECT ${SYNC_EXPR} st FROM orders o WHERE o.seller_id = ? AND o.deleted_at IS NULL AND ${ORDER_DATE} BETWEEN ? AND ?) GROUP BY st`).all(s.id, r.from, r.to).map(x => [x.st, x.n]));
      const done = (st.synced || 0) + (st.error || 0) + (st.review || 0); return { ...s, rate: done ? Math.round((st.synced || 0) * 1000 / done) / 10 : null };
    });
    const accounts = c.db.prepare('SELECT a.id, a.acc_name, a.enabled, a.last_received_at, s.name seller FROM accounts a LEFT JOIN sellers s ON s.id = a.seller_id WHERE a.team_id = ? AND a.archived_at IS NULL ORDER BY a.acc_name').all(t.id);
    const ov = overview(c.db, { team: String(t.id), preset: req.query.range, from: req.query.from, to: req.query.to, tz: c.tz });
    const history = c.db.prepare("SELECT * FROM activity_logs WHERE team_id = ? AND (action LIKE 'sync.%' OR action LIKE 'team.%') ORDER BY id DESC LIMIT 100").all(t.id);
    res.json({ team: teamOut(c.db, t), overview: ov, sellers, accounts, history, legacy_same_dest: (() => { const l = o27Settings(c.db, c.mode); return l.spreadsheet_id === t.sheet_spreadsheet_id && Number(l.gid) === Number(t.sheet_gid); })() });
  }));

  // ---------- Sellers ----------
  app.get('/api/mt/sellers', wrap((req, res) => {
    const c = C(); const tw = req.query.team && req.query.team !== 'all' ? (req.query.team === 'none' ? ' AND s.team_id IS NULL' : ' AND s.team_id = ' + Number(req.query.team)) : '';
    res.json(c.db.prepare(`SELECT s.*, t.name team_name, t.code team_code, t.color team_color, (SELECT COUNT(*) FROM accounts a WHERE a.seller_id = s.id AND a.archived_at IS NULL) accounts,
      (SELECT COUNT(*) FROM orders o WHERE o.seller_id = s.id AND o.deleted_at IS NULL) orders, (SELECT ROUND(SUM(earning), 2) FROM orders o WHERE o.seller_id = s.id AND o.deleted_at IS NULL) earning
      FROM sellers s LEFT JOIN teams t ON t.id = s.team_id WHERE 1 ${req.query.archived === '1' ? '' : "AND s.status <> 'archived'"}${tw} ORDER BY t.code, s.name`).all());
  }));
  app.post('/api/mt/sellers', wrap((req, res) => res.json(S.createSeller(C().db, req.body))));
  app.patch('/api/mt/sellers/:id', wrap((req, res) => res.json(S.updateSeller(C().db, req.params.id, req.body))));
  app.post('/api/mt/sellers/:id/archive', wrap((req, res) => { S.archiveSeller(C().db, req.params.id); res.json({ ok: true }); }));

  // ---------- Accounts ----------
  const accStatus = a => (a.archived_at ? 'archived' : a.review_status === 'needs_review' ? 'unverified' : !a.enabled ? 'paused' : a.mapping_error ? 'mapping_error' : a.last_received_at ? 'received' : 'configured');
  const ACC_SQL = `SELECT a.*, t.code team_code, t.name team_name, t.color team_color, s.code seller_code, s.name seller_name, s.team_id seller_team_id,
    (SELECT COUNT(*) FROM orders o WHERE o.account_id = a.id AND o.deleted_at IS NULL) total_orders,
    (SELECT COUNT(DISTINCT ${ORDER_KEY}) FROM orders o WHERE o.account_id = a.id AND o.deleted_at IS NULL AND ${ORDER_DATE} = ?) orders_today,
    (SELECT MAX(s2.synchronization_timestamp) FROM o27_sync s2 JOIN orders o2 ON o2.id = s2.local_order_id WHERE o2.account_id = a.id) last_sync
    FROM accounts a LEFT JOIN teams t ON t.id = a.team_id LEFT JOIN sellers s ON s.id = a.seller_id`;
  app.get('/api/mt/accounts', wrap((req, res) => {
    const c = C(); const today = todayIn(c.tz);
    const gmailOf = (() => { try { const leg = c.db.prepare('SELECT id FROM google_connections WHERE is_legacy = 1').get()?.id; const names = Object.fromEntries(c.db.prepare('SELECT id, display_name, COALESCE(verified_email, expected_email) e FROM google_connections').all().map(g => [g.id, g])); const tg = Object.fromEntries(c.db.prepare('SELECT id, gmail_connection_id g FROM teams').all().map(t => [t.id, t.g])); return a => { const id = a.gmail_connection_id || tg[a.team_id] || leg; return { gmail_id: id || null, gmail_name: names[id]?.display_name || null, gmail_email: names[id]?.e || null, gmail_override: !!a.gmail_connection_id }; }; } catch { return () => ({}); } })();
    let rows = c.db.prepare(`${ACC_SQL} ORDER BY a.acc_name`).all(today).map(a => ({ ...a, ...gmailOf(a), mapping_error: !!(a.seller_id && a.seller_team_id && a.team_id && a.seller_team_id !== a.team_id) }));
    rows = rows.map(a => ({ ...a, status: accStatus(a) }));
    const { team, seller, status, q } = req.query;
    if (team && team !== 'all') rows = rows.filter(a => (team === 'none' ? !a.team_id : a.team_id === Number(team)));
    if (seller) rows = rows.filter(a => a.seller_id === Number(seller));
    if (status) rows = rows.filter(a => a.status === status);
    else if (req.query.archived !== '1') rows = rows.filter(a => !a.archived_at);
    if (q) { const s = q.toLowerCase(); rows = rows.filter(a => [a.acc_name, a.source_email, a.alias, a.poshmark_username, a.id].some(x => String(x || '').toLowerCase().includes(s))); }
    res.json(rows);
  }));
  app.post('/api/mt/accounts', wrap((req, res) => res.json(S.createAccount(C().db, req.body))));
  app.patch('/api/mt/accounts/:id', wrap((req, res) => res.json(S.updateAccount(C().db, req.params.id, req.body))));
  app.post('/api/mt/accounts/:id/delete', wrap((req, res) => res.json(S.deleteAccount(C().db, req.params.id, req.body || {}))));
  app.post('/api/mt/accounts/:id/archive', wrap((req, res) => {
    const c = C(); const a = S.getAccount(c.db, req.params.id); if (!a) throw new Error('Không tìm thấy Account');
    c.db.prepare('UPDATE accounts SET archived_at = ?, enabled = 0 WHERE id = ?').run(now(), a.id); S.activity(c.db, 'account.archive', { team_id: a.team_id, account_id: a.id }); res.json({ ok: true });
  }));
  app.post('/api/mt/accounts/bulk-assign', wrap((req, res) => res.json({ updated: S.bulkAssign(C().db, (req.body.ids || []).map(String), { team_id: req.body.team_id, seller_id: req.body.seller_id, note: req.body.note }) })));
  app.get('/api/mt/accounts/:id/history', wrap((req, res) => res.json(S.accountHistory(C().db, req.params.id))));
  // Import CSV v2 (team/seller theo mã hoặc tên, Gmail thực tế theo Team, Cần kiểm tra thay vì tự sửa)
  app.post('/api/accounts-import/preview', wrap((req, res) => res.json(I.previewImport(C().db, req.body.csv))));
  app.post('/api/accounts-import/apply', wrap((req, res) => res.json(I.applyImport(C().db, req.body.csv, { lines: Array.isArray(req.body.lines) ? req.body.lines : undefined }))));
  app.post('/api/accounts-import/errors.csv', wrap((req, res) => res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="import_errors.csv"' }).send(I.errorsCsv(I.previewImport(C().db, req.body.csv)))));
  app.get('/api/accounts-import/template.csv', (req, res) => res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="import_acc_template.csv"' }).send('\uFEFF' + I.CSV_TEMPLATE));
  app.post('/api/mt/accounts/:id/confirm-review', wrap((req, res) => res.json(I.confirmReview(C().db, req.params.id, req.body || {}))));
  app.post('/api/mt/accounts/bulk-gmail', wrap((req, res) => {
    const db = C().db; const list = (req.body.ids || []).map(String).filter(Boolean); const cid = req.body.gmail_connection_id ? String(req.body.gmail_connection_id) : null;
    if (cid && !db.prepare('SELECT 1 FROM google_connections WHERE id = ?').get(cid)) throw new Error('Gmail connection không tồn tại');
    if (!list.length) throw new Error('Chưa chọn Account');
    // Chỉ đặt Gmail ghi đè cho Account (KHÔNG đổi iCloud Rule, KHÔNG đổi đơn cũ). Account NovaX: cần xác nhận rõ ràng.
    const novax = db.prepare(`SELECT COUNT(*) n FROM accounts a JOIN teams t ON t.id = a.team_id WHERE t.code = 'NOVAX' AND a.id IN (${list.map(() => '?').join(',')})`).get(...list).n;
    if (novax && !req.body.confirm_novax) throw Object.assign(new Error(`Có ${novax} Account NovaX trong lựa chọn — dùng "Chuyển Gmail nhận đơn" (có xem trước & rollback)`), { status: 400 });
    let n = 0; for (const id of list) n += Number(db.prepare('UPDATE accounts SET gmail_connection_id = ? WHERE id = ?').run(cid, id).changes);
    S.activity(db, 'account.bulk_gmail', { details: { count: n, gmail_connection_id: cid } });
    res.json({ updated: n });
  }));
  app.post('/api/mt/accounts/import/preview', wrap((req, res) => res.json(S.importPreview(C().db, req.body.csv))));
  app.post('/api/mt/accounts/import/apply', wrap((req, res) => res.json(S.importApply(C().db, req.body.csv))));
  app.get('/api/mt/accounts/export.csv', wrap((req, res) => {
    const c = C(); const rows = c.db.prepare(`${ACC_SQL} WHERE a.archived_at IS NULL ORDER BY a.acc_name`).all(todayIn(c.tz));
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="accounts.csv"' })
      .send(toCsv(['account_id', 'account_name', 'icloud_email', 'gmail_alias', 'seller_code', 'team_code', 'enabled', 'total_orders'], rows.map(a => [a.id, a.acc_name, a.source_email, a.alias, a.seller_code, a.team_code, a.enabled, a.total_orders])));
  }));
  app.get('/api/mt/accounts/template.csv', (req, res) => res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="accounts_template.csv"' }).send(S.CSV_TEMPLATE + '\n'));
  // Thử mapping: địa chỉ người nhận → Account → Seller → Team → nơi ghi (không xử lý email nào)
  app.post('/api/mt/accounts/test-mapping', wrap((req, res) => {
    const c = C(); const addr = String(req.body.address || '').trim().toLowerCase(); if (!addr) throw new Error('Nhập địa chỉ email (alias hoặc iCloud)');
    const list = c.db.prepare('SELECT * FROM accounts WHERE archived_at IS NULL AND (lower(alias) = ? OR lower(source_email) = ?)').all(addr, addr);
    const byAlias = list.filter(a => (a.alias || '').toLowerCase() === addr);
    const sharedAlias = byAlias.length > 1;
    const a = sharedAlias ? null : list[0];
    if (!a) return res.json({ ok: false, reason: sharedAlias ? `Địa chỉ này dùng chung cho ${byAlias.length} Account — dùng email iCloud nguồn để phân biệt` : 'Không có Account nào khớp → email sẽ vào Needs Review' });
    const t = a.team_id ? S.getTeam(c.db, a.team_id) : null; const s = a.seller_id ? S.getSeller(c.db, a.seller_id) : null;
    res.json({ ok: !!t, account: { id: a.id, acc_name: a.acc_name, enabled: !!a.enabled }, seller: s && { id: s.id, name: s.name }, team: t && { id: t.id, code: t.code, name: t.name },
      destination: t ? (t.dest_active ? `Sheet của Team (${t.sheet_name}, GID ${t.sheet_gid})` : 'Nơi ghi Order 2027 hiện tại (Team chưa xác nhận nơi ghi riêng)') : null,
      reason: t ? null : 'Account chưa có Team → đơn sẽ được lưu nhưng KHÔNG ghi Google Sheets (Needs Review)' });
  }));

  // ---------- All Orders (phân trang phía server) ----------
  const ORDER_COLS = { date: 'o.date', team: 't.code', seller: 'o.seller', account: 'o.acc_name', buyer: 'o.buyer_id', tracking: 'o.tracking', earning: 'o.earning', stt: 'o.stt', created: 'o.created_at' };
  function orderQuery(q0, tz) {
    const q = { ...q0 }; if (q.range) { const r = rangeOf(q.range, { from: q.from, to: q.to, tz }); q.from = r.from; q.to = r.to; }
    const where = ['o.deleted_at IS NULL']; const args = [];
    const tw = teamWhere(q.team, 'o', q.gmail); if (tw.sql) { where.push(tw.sql.replace(/^ AND /, '')); args.push(...tw.args); }
    if (q.seller) { where.push('o.seller_id = ?'); args.push(Number(q.seller)); }
    if (q.account) { where.push('o.account_id = ?'); args.push(String(q.account)); }
    if (q.from) { where.push(`${ORDER_DATE} >= ?`); args.push(q.from); } // lọc theo ngày bán (như Dashboard/Sheet)
    if (q.to) { where.push(`${ORDER_DATE} <= ?`); args.push(q.to); }
    if (q.status) { where.push(`${SYNC_EXPR} = ?`); args.push(q.status); }
    if (q.q) { const like = `%${String(q.q).trim()}%`; where.push('(o.tracking LIKE ? OR o.buyer_id LIKE ? OR o.marketplace_order_id LIKE ? OR o.acc_name LIKE ?)'); args.push(like, like, like, like); }
    return { where: where.join(' AND '), args };
  }
  const ORDER_SELECT = `SELECT o.id, o.stt, o.date, o.sale_date, o.team_id, COALESCE(o.team_name_snapshot, o.team) team, t.code team_code, t.color team_color, COALESCE(o.seller_name_snapshot, o.seller) seller,
    o.account_id, o.acc_name, o.buyer_id, o.marketplace_order_id, o.tracking, o.label_url, o.mockup_mt, o.earning, o.created_at,
    (SELECT i.loai_ao FROM o27_items i WHERE i.order_id = o.id AND i.deleted_at IS NULL ORDER BY i.pos LIMIT 1) type,
    (SELECT i.size FROM o27_items i WHERE i.order_id = o.id AND i.deleted_at IS NULL ORDER BY i.pos LIMIT 1) size,
    (SELECT i.color FROM o27_items i WHERE i.order_id = o.id AND i.deleted_at IS NULL ORDER BY i.pos LIMIT 1) color,
    COALESCE((SELECT SUM(COALESCE(i.qty, 1)) FROM o27_items i WHERE i.order_id = o.id AND i.deleted_at IS NULL), o.qty) quantity,
    (SELECT COUNT(*) FROM o27_items i WHERE i.order_id = o.id AND i.deleted_at IS NULL) items,
    (SELECT m.id FROM mockups m WHERE m.order_id = o.id AND m.local_path IS NOT NULL ORDER BY m.position LIMIT 1) mockup_id,
    ${SYNC_EXPR} sync_status, (SELECT MAX(s.synchronization_timestamp) FROM o27_sync s WHERE s.local_order_id = o.id) last_sync,
    (SELECT MIN(s.destination_row_number) FROM o27_sync s WHERE s.local_order_id = o.id AND s.synchronization_status = 'synced') sheet_row,
    (SELECT s.destination_spreadsheet_id || ':' || s.destination_worksheet_gid FROM o27_sync s WHERE s.local_order_id = o.id ORDER BY s.updated_at DESC LIMIT 1) dest
    , COALESCE((SELECT g.display_name FROM google_connections g WHERE g.id = o.gmail_connection_id), CASE WHEN o.source IN ('gmail','demo') THEN (SELECT g.display_name FROM google_connections g WHERE g.is_legacy = 1) END) gmail_name
    FROM orders o LEFT JOIN teams t ON t.id = o.team_id`;
  app.get('/api/mt/orders', wrap((req, res) => {
    const c = C(); const { where, args } = orderQuery(req.query, c.tz);
    const size = Math.min(200, Math.max(10, Number(req.query.size) || 50)); const page = Math.max(1, Number(req.query.page) || 1);
    const sort = ORDER_COLS[req.query.sort] || 'o.stt'; const dir = req.query.dir === 'asc' ? 'ASC' : 'DESC';
    const total = c.db.prepare(`SELECT COUNT(*) n FROM orders o WHERE ${where}`).get(...args).n;
    const rows = c.db.prepare(`${ORDER_SELECT} WHERE ${where} ORDER BY ${sort} ${dir}, o.id DESC LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
    res.json({ total, page, size, rows });
  }));
  app.get('/api/mt/orders/export.csv', wrap((req, res) => {
    const c = C(); const { where, args } = orderQuery(req.query, c.tz);
    const rows = c.db.prepare(`${ORDER_SELECT} WHERE ${where} ORDER BY o.stt DESC LIMIT 20000`).all(...args);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="all-orders.csv"' })
      .send(toCsv(['STT', 'Date', 'Team', 'Seller', 'Account', 'Buyer', 'Order Number', 'Tracking', 'Label', 'Type', 'Size', 'Color', 'Quantity', 'Earning', 'Sync Status', 'Last Sync'],
        rows.map(o => [o.stt, o.date, o.team_code || o.team, o.seller, o.acc_name, o.buyer_id, o.marketplace_order_id, o.tracking, o.label_url, o.type, o.size, o.color, o.quantity, o.earning, SYNC_VI[o.sync_status], o.last_sync])));
  }));
  app.get('/api/mt/orders/:id', wrap((req, res) => {
    const c = C(); const id = Number(req.params.id);
    const o = c.db.prepare(`${ORDER_SELECT} WHERE o.id = ?`).get(id); if (!o) return res.status(404).json({ error: 'Không tìm thấy đơn' });
    const team = o.team_id ? S.getTeam(c.db, o.team_id) : null;
    res.json({ order: o, team: team && { id: team.id, code: team.code, name: team.name, color: team.color, sheet_name: team.sheet_name, dest_active: !!team.dest_active },
      account: o.account_id ? c.db.prepare('SELECT id, acc_name, alias, poshmark_username, enabled FROM accounts WHERE id = ?').get(o.account_id) : null,
      items: c.db.prepare('SELECT id, pos, loai_ao, size, color, qty, so_mat FROM o27_items WHERE order_id = ? AND deleted_at IS NULL ORDER BY pos').all(id),
      labels: c.db.prepare('SELECT id, version, filename, drive_link, active, created_at FROM label_versions WHERE order_id = ? ORDER BY version DESC').all(id),
      mockups: c.db.prepare('SELECT id, position, mockup_front_upload_status status, mockup_front_drive_url url, mockup_front_error error FROM mockups WHERE order_id = ? ORDER BY position').all(id),
      email: c.db.prepare('SELECT id, received_at, subject, gmail_message_id, status FROM inbound_labels WHERE order_id = ? ORDER BY id').all(id).map(e => ({ ...e, gmail_message_id: e.gmail_message_id ? String(e.gmail_message_id).slice(0, 6) + '…' : null })),
      sync: c.db.prepare('SELECT destination_spreadsheet_id sid, destination_worksheet_gid gid, destination_row_number row, synchronization_status status, last_error, retry_count, next_attempt_at, synchronization_timestamp synced_at, updated_at FROM o27_sync WHERE local_order_id = ? ORDER BY id').all(id)
        .map(s => ({ ...s, url: `https://docs.google.com/spreadsheets/d/${s.sid}/edit#gid=${s.gid}${s.row ? `&range=A${s.row}` : ''}`, fix: s.last_error ? explain(s.last_error) : null })),
      sync_log: c.db.prepare('SELECT at, action, ok, message FROM o27_sync_log WHERE local_order_id = ? ORDER BY id DESC LIMIT 30').all(id),
      audit: c.db.prepare('SELECT at, action, result, details FROM activity_logs WHERE order_id = ? ORDER BY id DESC LIMIT 30').all(id) });
  }));
  // Bulk retry: mỗi đơn về đúng nơi ghi của nó (Team đã xác nhận → Sheet Team; còn lại → nơi ghi Order 2027)
  app.post('/api/mt/orders/retry', wrap(async (req, res) => {
    const c = C(); const list = ids(req.body.orderIds); if (!list.length) throw new Error('Chọn đơn cần thử lại');
    const { requeue } = await import('../o27/engine.js'); const { o27Ctx } = await import('../o27/routes.js');
    const byTeam = new Map(); for (const id of list) { const t = c.db.prepare('SELECT team_id FROM orders WHERE id = ?').get(id)?.team_id; const team = t ? S.getTeam(c.db, t) : null; const k = team?.dest_active ? team.id : 0; byTeam.set(k, [...(byTeam.get(k) || []), id]); }
    let n = 0;
    for (const [k, l] of byTeam) { if (k) n += Y.retryTeam(c, k, l); else { requeue(o27Ctx(c), l); n += l.length; } }
    S.activity(c.db, 'sync.retry', { details: { orders: n } }); res.json({ queued: n });
  }));

  // ---------- Sync Center ----------
  app.get('/api/mt/sync-center', wrap((req, res) => {
    const c = C(); const today = todayIn(c.tz); const db = c.db;
    const tot = Object.fromEntries(db.prepare(`SELECT st, COUNT(*) n FROM (SELECT ${SYNC_EXPR} st FROM orders o WHERE o.deleted_at IS NULL) GROUP BY st`).all().map(x => [x.st, x.n]));
    const processing = db.prepare("SELECT COUNT(DISTINCT local_order_id) n FROM o27_sync WHERE synchronization_status IN ('writing','verify')").get().n;
    const dup = db.prepare("SELECT COUNT(DISTINCT local_order_id) n FROM o27_sync WHERE synchronization_status = 'duplicate'").get().n;
    const received = db.prepare('SELECT COUNT(*) n FROM orders WHERE deleted_at IS NULL').get().n;
    const legacy = o27Settings(db, c.mode);
    const rowFor = (t) => {
      const w = t ? 'o.team_id = ?' : (db.prepare("SELECT 1 FROM teams WHERE status <> 'archived'").get() ? "(o.team_id IS NULL OR o.team_id IN (SELECT id FROM teams WHERE dest_active = 0))" : '1'); const a = t ? [t.id] : [];
      const st = Object.fromEntries(db.prepare(`SELECT st, COUNT(*) n FROM (SELECT ${SYNC_EXPR} st FROM orders o WHERE o.deleted_at IS NULL AND ${w}) GROUP BY st`).all(...a).map(x => [x.st, x.n]));
      const done = (st.synced || 0) + (st.error || 0) + (st.review || 0);
      const lastErr = db.prepare(`SELECT s.last_error e, s.updated_at at FROM o27_sync s JOIN orders o ON o.id = s.local_order_id WHERE ${w} AND s.last_error IS NOT NULL AND s.synchronization_status <> 'synced' ORDER BY s.updated_at DESC LIMIT 1`).get(...a);
      const next = db.prepare(`SELECT MIN(s.next_attempt_at) t FROM o27_sync s JOIN orders o ON o.id = s.local_order_id WHERE ${w} AND s.synchronization_status IN ('pending','verify')`).get(...a).t;
      return { received_today: db.prepare(`SELECT COUNT(DISTINCT ${ORDER_KEY}) n FROM orders o WHERE o.deleted_at IS NULL AND ${ORDER_DATE} = ? AND ${w}`).get(today, ...a).n,
        synced_today: db.prepare(`SELECT COUNT(DISTINCT s.local_order_id) n FROM o27_sync s JOIN orders o ON o.id = s.local_order_id WHERE s.synchronization_status = 'synced' AND s.synchronization_timestamp >= ? AND ${w}`).get(today, ...a).n,
        pending: st.pending || 0, failed: st.error || 0, review: st.review || 0, synced: st.synced || 0, rate: done ? Math.round((st.synced || 0) * 1000 / done) / 10 : null,
        last_error: lastErr?.e || null, last_error_at: lastErr?.at || null, next_retry: next };
    };
    const teams = S.listTeams(db).map(t => {
      const chk = t.sheet_check ? JSON.parse(t.sheet_check) : null;
      return { id: t.id, code: t.code, name: t.name, color: t.color, dest_active: !!t.dest_active, auto_sync: !!t.auto_sync, paused: t.paused, sync_enabled: !!t.sync_enabled, intake_enabled: !!t.intake_enabled,
        sheets_status: !t.sheet_spreadsheet_id ? 'unconfigured' : t.paused ? 'paused' : t.dest_active ? 'active' : chk?.ok ? 'checked' : chk ? 'failed' : 'unchecked',
        drive_status: t.drive_enabled && t.drive_root_id ? 'active' : 'legacy', gmail_status: 'shared', last_success: t.last_success,
        sheet_url: t.sheet_spreadsheet_id ? `https://docs.google.com/spreadsheets/d/${t.sheet_spreadsheet_id}/edit#gid=${t.sheet_gid ?? 0}` : null, ...rowFor(t) };
    });
    const legacyRow = { id: 0, code: 'O2027', name: 'Nơi ghi Order 2027 hiện tại', color: '#64748b', dest_active: !!legacy.confirmed_at, auto_sync: !!legacy.auto_sync, paused: legacy.paused,
      sheets_status: legacy.paused ? 'paused' : legacy.confirmed_at ? 'active' : 'unchecked', drive_status: 'legacy', gmail_status: 'shared', last_success: legacy.last_success,
      sheet_url: c.mode === 'live' ? `https://docs.google.com/spreadsheets/d/${legacy.spreadsheet_id}/edit#gid=${legacy.gid}` : '/api/o27/fake-sheet', ...rowFor(null) };
    const errors = db.prepare(`SELECT s.local_order_id order_id, o.stt, o.tracking, o.acc_name, o.team_id, t.code team_code, t.name team_name, t.color team_color, s.synchronization_status status, s.last_error, s.retry_count, s.next_attempt_at, s.updated_at
      FROM o27_sync s JOIN orders o ON o.id = s.local_order_id LEFT JOIN teams t ON t.id = o.team_id WHERE s.synchronization_status IN (${req.query.status === 'pending' ? "'pending','writing','verify'" : "'error','review','duplicate'"})
      GROUP BY s.local_order_id ORDER BY s.updated_at DESC LIMIT 200`).all().map(e => ({ ...e, ...explain(e.last_error) }));
    res.json({ totals: { received, synced: tot.synced || 0, pending: tot.pending || 0, processing, failed: tot.error || 0, duplicate: dup, review: (tot.review || 0) }, teams, legacy: legacyRow, errors, quota: quotaUsage() });
  }));
  app.post('/api/mt/sync/retry-all', wrap(async (req, res) => {
    const c = C(); const list = c.db.prepare("SELECT DISTINCT local_order_id id FROM o27_sync WHERE synchronization_status = 'error' AND (last_error IS NULL OR last_error NOT LIKE '%403%')").all().map(r => r.id);
    if (!list.length) return res.json({ queued: 0 });
    req.body.orderIds = list; const { requeue } = await import('../o27/engine.js'); const { o27Ctx } = await import('../o27/routes.js');
    let n = 0; const byTeam = new Map(); for (const id of list) { const t = c.db.prepare('SELECT t.id, t.dest_active FROM orders o LEFT JOIN teams t ON t.id = o.team_id WHERE o.id = ?').get(id); const k = t?.dest_active ? t.id : 0; byTeam.set(k, [...(byTeam.get(k) || []), id]); }
    for (const [k, l] of byTeam) { if (k) n += Y.retryTeam(c, k, l); else { requeue(o27Ctx(c), l); n += l.length; } }
    S.activity(c.db, 'sync.retry_all', { details: { orders: n } }); res.json({ queued: n });
  }));

  // ---------- Needs Review ----------
  app.get('/api/mt/review', wrap((req, res) => {
    const c = C(); const db = c.db; const groups = [];
    const inbound = db.prepare(`SELECT i.id, i.received_at, i.subject, i.to_addr, i.status, i.message, i.account_id, a.acc_name FROM inbound_labels i LEFT JOIN accounts a ON a.id = i.account_id
      WHERE i.status IN ('needs_review','error','partial') ORDER BY i.id DESC LIMIT 300`).all();
    const g = (key, title, items, hint) => groups.push({ key, title, count: items.length, items: items.slice(0, 100), hint });
    g('unknown_account', 'Unknown Account', inbound.filter(i => !i.account_id), 'Gán Account ở Label Inbox → đơn được tạo đúng Team, không trùng');
    g('label', 'Missing / Invalid PDF', inbound.filter(i => i.account_id && /PDF|đọc|barcode|mã vạch/i.test(i.message || '')), 'Xem PDF gốc trong Label Inbox, thử lại hoặc bỏ qua');
    g('account_paused', 'Account tạm dừng / khác', inbound.filter(i => i.account_id && !/PDF|đọc|barcode|mã vạch/i.test(i.message || '')), 'Bật Account hoặc xử lý trong Label Inbox');
    const hasTeams = db.prepare("SELECT 1 FROM teams WHERE status <> 'archived'").get();
    g('missing_team', 'Missing Team', hasTeams ? db.prepare(`SELECT o.id order_id, o.stt, o.acc_name, o.tracking, o.date, o.account_id FROM orders o WHERE o.deleted_at IS NULL AND o.team_id IS NULL AND ${SYNC_EXPR} <> 'synced' ORDER BY o.id DESC LIMIT 200`).all() : [], 'Gán Team cho Account rồi bấm "Gán Team cho đơn" — đơn cũ không tự đổi Team');
    g('sync', 'Duplicate / Conflict / Sheets mapping', db.prepare(`SELECT s.local_order_id order_id, o.stt, o.acc_name, o.tracking, s.synchronization_status status, s.last_error FROM o27_sync s JOIN orders o ON o.id = s.local_order_id
      WHERE s.synchronization_status IN ('review','duplicate','error') GROUP BY s.local_order_id ORDER BY s.updated_at DESC LIMIT 200`).all().map(x => ({ ...x, ...explain(x.last_error) })), 'Mở đơn để xem chi tiết; Thử lại khi đã xử lý');
    g('drive', 'Drive upload failed', db.prepare("SELECT m.order_id, o.stt, o.acc_name, m.mockup_front_error last_error FROM mockups m JOIN orders o ON o.id = m.order_id WHERE m.mockup_front_upload_status = 'failed' ORDER BY m.id DESC LIMIT 100").all(), 'Kiểm tra kết nối Google Drive; bấm "Bổ sung Mockup MT" ở Order 2027');
    g('missing_dest', 'Missing destination', db.prepare("SELECT id team_id, code, name FROM teams WHERE status = 'active' AND (sheet_spreadsheet_id IS NULL OR dest_active = 0)").all(), 'Nhập Spreadsheet URL, Test Connection và xác nhận nơi ghi trong Team');
    res.json({ groups });
  }));
  // Gán Team cho đơn chưa có Team — CHỈ khi Admin xác nhận, theo mapping HIỆN TẠI của Account
  app.post('/api/mt/review/assign-team', wrap((req, res) => {
    const c = C(); const list = ids(req.body.orderIds); let n = 0;
    for (const id of list) { const o = c.db.prepare('SELECT * FROM orders WHERE id = ? AND team_id IS NULL').get(id); if (!o?.account_id) continue; const a = S.getAccount(c.db, o.account_id); if (S.stampOrder(c.db, id, a)) { n++; S.activity(c.db, 'order.assign_team', { team_id: a.team_id, account_id: a.id, order_id: id }); } }
    res.json({ updated: n });
  }));

  // ---------- Notifications ----------
  app.get('/api/mt/notifications', wrap((req, res) => res.json(C().db.prepare(`SELECT * FROM notifications WHERE ${req.query.all === '1' ? '1' : 'resolved_at IS NULL'} ORDER BY resolved_at IS NOT NULL, read_at IS NOT NULL, level = 'error' DESC, last_at DESC LIMIT 200`).all())));
  app.post('/api/mt/notifications/:id/read', wrap((req, res) => { C().db.prepare('UPDATE notifications SET read_at = ? WHERE id = ?').run(now(), Number(req.params.id)); res.json({ ok: true }); }));
  app.post('/api/mt/notifications/read-all', wrap((req, res) => { C().db.prepare('UPDATE notifications SET read_at = ? WHERE read_at IS NULL').run(now()); res.json({ ok: true }); }));
  app.post('/api/mt/notifications/:id/resolve', wrap((req, res) => { C().db.prepare('UPDATE notifications SET resolved_at = ? WHERE id = ?').run(now(), Number(req.params.id)); res.json({ ok: true }); }));

  // ---------- Activity Logs ----------
  app.get('/api/mt/activity', wrap((req, res) => {
    const c = C(); const w = ['1']; const a = [];
    if (req.query.team && req.query.team !== 'all') { w.push('l.team_id = ?'); a.push(Number(req.query.team)); }
    if (req.query.action) { w.push('l.action LIKE ?'); a.push(`${req.query.action}%`); }
    if (req.query.from) { w.push('l.at >= ?'); a.push(req.query.from); }
    if (req.query.to) { w.push('l.at <= ?'); a.push(req.query.to + 'T23:59:59Z'); }
    res.json(c.db.prepare(`SELECT l.*, t.code team_code FROM activity_logs l LEFT JOIN teams t ON t.id = l.team_id WHERE ${w.join(' AND ')} ORDER BY l.id DESC LIMIT 500`).all(...a));
  }));

  // ---------- Migration dữ liệu cũ ----------
  app.get('/api/mt/migration/preview', wrap((req, res) => { const c = C(); const p = S.migrationPreview(c.db); const l = o27Settings(c.db, c.mode); p.destinations.order2027 = { spreadsheet_id: l.spreadsheet_id, gid: l.gid, sheet: l.sheet_name, auto_sync: !!l.auto_sync }; res.json(p); }));
  app.post('/api/mt/migration/apply', wrap((req, res) => { if (!req.body.confirm) throw new Error('Cần xác nhận'); res.json(S.migrationApply(C().db, { teams: req.body.teams })); }));

  // Demo: tạo dữ liệu mẫu 8 Team (chỉ Demo Mode, không bao giờ trên Live)
  app.post('/api/mt/demo/seed', wrap(async (req, res) => { const c = C(); if (c.mode !== 'demo') throw new Error('Chỉ dùng trong Demo Mode'); const { seedMultiTeam } = await import('./demo.js'); res.json(seedMultiTeam(c.db, c.mode)); }));

  // ---------- Cấu hình quota Google Sheets (dùng chung mọi Team) ----------
  app.get('/api/mt/settings', wrap((req, res) => res.json({ quota: getSetting(C().db, 'sheets_quota', { read: 45, write: 45 }) })));
  app.post('/api/mt/settings', wrap((req, res) => {
    const c = C(); const q = { read: Math.max(5, Math.min(300, Number(req.body.read) || 45)), write: Math.max(5, Math.min(300, Number(req.body.write) || 45)) };
    setSetting(c.db, 'sheets_quota', q); setSheetsQuota(q); S.activity(c.db, 'settings.quota', { details: q }); res.json({ quota: q });
  }));
}

// ---------- Worker nền Multi-Team + đánh giá cảnh báo (một tiến trình, không chạy trùng khi reload) ----------
let started = false; let busy = false; let lastEval = 0;
export function startMTWorker(ctx) {
  if (started) return; started = true;
  try { setSheetsQuota(getSetting(ctx().db, 'sheets_quota', { read: 45, write: 45 })); } catch { /* */ }
  const tick = async () => {
    if (busy) return; busy = true;
    try {
      const c = ctx();
      for (const x of await Y.teamWorkerTick(c)) if (x.status !== 'blocked') console.log('[multi-team]', x.team, x.orderId ? `đơn #${x.orderId}:` : '', x.status, '—', x.message || '');
      if (Date.now() - lastEval > 60000) { lastEval = Date.now(); evaluateAlerts(c); }
    } catch (e) { console.error('[multi-team]', e.message); }
    finally { busy = false; }
  };
  setInterval(tick, 4000).unref();
}
// Cảnh báo gộp theo nguyên nhân + Team (không tạo hàng trăm thông báo trùng); tự đóng khi hết nguyên nhân
export function evaluateAlerts(c) {
  const { db, mode } = c; const set = (key, cond, opts) => (cond ? S.notify(db, key, opts) : S.resolveNotification(db, key));
  if (mode === 'live') set('oauth', !isConnected(db), { level: 'error', title: 'Google OAuth mất kết nối', message: 'Kết nối lại Google trong Settings — Gmail, Sheets, Drive đang dừng', link: '/settings' });
  const hasTeams = db.prepare("SELECT 1 FROM teams WHERE status <> 'archived'").get();
  const noTeam = hasTeams ? db.prepare('SELECT COUNT(*) n FROM accounts WHERE team_id IS NULL AND enabled = 1 AND archived_at IS NULL').get().n : 0;
  set('account-no-team', noTeam > 0, { title: `${noTeam} Account chưa có Team`, message: 'Đơn từ các Account này được lưu nhưng không ghi Google Sheets', link: '/accounts?team=none' });
  const bad = db.prepare('SELECT COUNT(*) n FROM accounts a JOIN sellers s ON s.id = a.seller_id WHERE a.team_id IS NOT NULL AND s.team_id IS NOT NULL AND s.team_id <> a.team_id').get().n;
  set('seller-mapping', bad > 0, { level: 'error', title: `${bad} Account có Seller không thuộc Team`, message: 'Sửa mapping trong trang Accounts', link: '/accounts?status=mapping_error' });
  const unknown = db.prepare("SELECT COUNT(*) n FROM inbound_labels WHERE status = 'needs_review' AND account_id IS NULL").get().n;
  set('unknown-account', unknown > 0, { level: 'error', title: `${unknown} email không xác định được Account`, message: 'Xử lý trong Needs Review / Label Inbox', link: '/review?group=unknown_account' });
  for (const t of db.prepare("SELECT * FROM teams WHERE status <> 'archived'").all()) {
    const failed = db.prepare("SELECT COUNT(DISTINCT s.local_order_id) n FROM o27_sync s JOIN orders o ON o.id = s.local_order_id WHERE o.team_id = ? AND s.synchronization_status = 'error'").get(t.id).n;
    set(`team-failed:${t.id}`, failed > 0, { level: 'error', title: `Team ${t.code}: ${failed} đơn sync thất bại`, message: 'Mở Sync Center để xem lỗi và thử lại', team_id: t.id, link: '/sync?status=error' });
    const conflict = db.prepare("SELECT COUNT(DISTINCT s.local_order_id) n FROM o27_sync s JOIN orders o ON o.id = s.local_order_id WHERE o.team_id = ? AND s.synchronization_status IN ('review','duplicate')").get(t.id).n;
    set(`team-conflict:${t.id}`, conflict > 0, { title: `Team ${t.code}: ${conflict} đơn trùng / xung đột`, message: 'Kiểm tra trong Needs Review', team_id: t.id, link: '/review?group=sync' });
    const stuck = db.prepare("SELECT COUNT(DISTINCT s.local_order_id) n FROM o27_sync s JOIN orders o ON o.id = s.local_order_id WHERE o.team_id = ? AND s.synchronization_status IN ('pending','writing','verify') AND s.updated_at < ?").get(t.id, new Date(Date.now() - (t.warn_pending_minutes || 30) * 60000).toISOString()).n;
    set(`team-stuck:${t.id}`, stuck > 0 && !t.paused, { title: `Team ${t.code}: ${stuck} đơn chờ quá ${t.warn_pending_minutes || 30} phút`, message: 'Kiểm tra kết nối / quota trong Sync Center', team_id: t.id, link: '/sync?status=pending' });
    if (!t.paused) S.resolveNotification(db, `team-paused:${t.id}`);
  }
  const drive = db.prepare("SELECT COUNT(*) n FROM mockups WHERE mockup_front_upload_status = 'failed' AND mockup_front_error LIKE '%Drive%'").get().n;
  set('drive-failed', drive > 0, { level: 'error', title: `${drive} lần upload Google Drive thất bại`, message: 'Kiểm tra kết nối Google Drive', link: '/review?group=drive' });
  void attention;
}
