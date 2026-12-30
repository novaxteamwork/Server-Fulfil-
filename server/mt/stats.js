// Số liệu Dashboard / Sync Center — chỉ dữ liệu thật trong DB. Một đơn = một tracking khác nhau (không đếm theo item),
// Earning cộng theo đơn (không cộng trùng giữa item), trạng thái Sync gộp theo đơn (không đếm trùng Order / Order 2027).
const DAY = 864e5;
const iso = d => d.toISOString().slice(0, 10);
export function todayIn(tz) { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Asia/Ho_Chi_Minh' }).format(new Date()); }
export function rangeOf(preset, { from, to, tz } = {}) {
  const t = new Date(todayIn(tz) + 'T00:00:00Z'); const add = (d, n) => new Date(d.getTime() + n * DAY);
  let a, b;
  switch (preset) {
    case 'today': a = b = t; break;
    case 'yesterday': a = b = add(t, -1); break;
    case '7d': a = add(t, -6); b = t; break;
    case 'this_month': a = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1)); b = t; break;
    case 'last_month': a = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1)); b = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0)); break;
    case 'custom': a = new Date((from || iso(t)) + 'T00:00:00Z'); b = new Date((to || iso(t)) + 'T00:00:00Z'); break;
    default: a = add(t, -29); b = t; // 30d
  }
  if (a > b) [a, b] = [b, a];
  const len = Math.round((b - a) / DAY) + 1;
  return { from: iso(a), to: iso(b), days: len, prevFrom: iso(add(a, -len)), prevTo: iso(add(a, -1)) };
}
// Bộ lọc Team: 'all' | 'none' (chưa phân Team) | id
// Lọc theo Gmail connection nhận đơn (đơn cũ chưa có snapshot = Gmail cũ/legacy)
export function gmailWhere(gmail, alias = 'o') {
  if (!gmail || gmail === 'all') return { sql: '', args: [] };
  return { sql: ` AND (${alias}.gmail_connection_id = ? OR (${alias}.gmail_connection_id IS NULL AND ? IN (SELECT id FROM google_connections WHERE is_legacy = 1)))`, args: [String(gmail), String(gmail)] };
}
export function teamWhere(team, alias = 'o', gmail = null) {
  const g = gmailWhere(gmail, alias);
  const t = teamWhere0(team, alias); return { sql: t.sql + g.sql, args: [...t.args, ...g.args] };
}
function teamWhere0(team, alias) {
  if (!team || team === 'all') return { sql: '', args: [] };
  if (team === 'none') return { sql: ` AND ${alias}.team_id IS NULL`, args: [] };
  return { sql: ` AND ${alias}.team_id = ?`, args: [Number(team)] };
}
// Trạng thái Sync của đơn (gộp mọi item, mọi nơi ghi SAN PM)
export const SYNC_EXPR = `(SELECT CASE WHEN COUNT(*) = 0 THEN 'none'
  WHEN SUM(s.synchronization_status = 'error') > 0 THEN 'error'
  WHEN SUM(s.synchronization_status IN ('review','duplicate')) > 0 THEN 'review'
  WHEN SUM(s.synchronization_status IN ('pending','writing','verify')) > 0 THEN 'pending'
  ELSE 'synced' END FROM o27_sync s WHERE s.local_order_id = o.id)`;

// Một ĐƠN = một tracking khác nhau (một đơn nhiều sản phẩm/item vẫn là 1 đơn; dòng trùng tracking không đếm 2 lần).
// Ngày của đơn = NGÀY BÁN (như cột Date trên SAN PM / Poshmark US T12); thiếu ngày bán thì dùng ngày nhận email.
export const ORDER_KEY = `COALESCE(NULLIF(REPLACE(o.tracking, ' ', ''), ''), 'id:' || o.id)`;
export const ORDER_DATE = `COALESCE(NULLIF(o.sale_date, ''), o.date)`;
const ITEMS = `MAX(1, (SELECT COUNT(*) FROM o27_items i WHERE i.order_id = o.id))`;
// Bảng tạm gộp theo tracking: k, d (ngày bán), earning (không cộng trùng), items, team_id, seller_id, account_id, st (trạng thái sync xấu nhất)
const RANK = `CASE st WHEN 'error' THEN 4 WHEN 'review' THEN 3 WHEN 'pending' THEN 2 WHEN 'none' THEN 1 ELSE 0 END`;
export function ordersAgg(where = '') {
  return `(SELECT k, MIN(d) d, MAX(earning) earning, MAX(items) items, MAX(team_id) team_id, MAX(seller_id) seller_id, MAX(account_id) account_id,
      CASE MAX(${RANK}) WHEN 4 THEN 'error' WHEN 3 THEN 'review' WHEN 2 THEN 'pending' WHEN 1 THEN 'none' ELSE 'synced' END st
    FROM (SELECT ${ORDER_KEY} k, ${ORDER_DATE} d, o.earning, ${ITEMS} items, o.team_id, o.seller_id, o.account_id, ${SYNC_EXPR} st FROM orders o WHERE o.deleted_at IS NULL${where}) GROUP BY k)`;
}
const agg = (tw, extra = '') => ordersAgg(`${tw.sql}${extra}`);

function kpis(db, r, tw) {
  const q = (from, to) => db.prepare(`SELECT COUNT(*) orders, SUM(earning) earning, COUNT(earning) with_earning, SUM(items) items FROM ${agg(tw)} WHERE d BETWEEN ? AND ?`).get(...tw.args, from, to);
  const cur = q(r.from, r.to), prev = q(r.prevFrom, r.prevTo);
  const s = Object.fromEntries(db.prepare(`SELECT st, COUNT(*) n FROM ${agg(tw)} WHERE d BETWEEN ? AND ? GROUP BY st`).all(...tw.args, r.from, r.to).map(x => [x.st, x.n]));
  const hasPrev = db.prepare(`SELECT 1 FROM orders o WHERE o.deleted_at IS NULL AND ${ORDER_DATE} < ?${tw.sql} LIMIT 1`).get(r.from, ...tw.args);
  return {
    orders: cur.orders, items: cur.items || 0, earning: cur.with_earning ? Math.round(cur.earning * 100) / 100 : null,
    prev: hasPrev ? { orders: prev.orders, earning: prev.with_earning ? Math.round(prev.earning * 100) / 100 : null } : null,
    synced: s.synced || 0, pending: s.pending || 0, failed: s.error || 0, review: s.review || 0, unsynced: s.none || 0,
  };
}
export function overview(db, { team, preset, from, to, tz, gmail }) {
  const r = rangeOf(preset, { from, to, tz }); const tw = teamWhere(team, 'o', gmail);
  const today = todayIn(tz);
  const k = kpis(db, r, tw);
  const t = db.prepare(`SELECT COUNT(*) n, SUM(items) items FROM ${agg(tw)} WHERE d = ?`).get(...tw.args, today);
  k.today = t.n; k.today_items = t.items || 0;
  k.teams = db.prepare("SELECT COUNT(*) n FROM teams WHERE status = 'active'").get().n;
  k.accounts = db.prepare(`SELECT COUNT(*) n FROM accounts a WHERE a.enabled = 1 AND a.archived_at IS NULL${team && team !== 'all' ? (team === 'none' ? ' AND a.team_id IS NULL' : ' AND a.team_id = ?') : ''}`).get(...(team && team !== 'all' && team !== 'none' ? [Number(team)] : [])).n;
  const byDay = db.prepare(`SELECT d, COUNT(*) orders, ROUND(SUM(earning), 2) earning FROM ${agg(tw)} WHERE d BETWEEN ? AND ? GROUP BY d ORDER BY d`).all(...tw.args, r.from, r.to);
  const days = []; for (let x = new Date(r.from + 'T00:00:00Z'); iso(x) <= r.to; x = new Date(x.getTime() + DAY)) { const d = iso(x); const y = byDay.find(z => z.d === d); days.push({ d, orders: y?.orders || 0, earning: y?.earning ?? 0 }); }
  const byTeam = db.prepare(`SELECT COALESCE(t.id, 0) id, COALESCE(t.code, 'Chưa phân') code, COALESCE(t.name, 'Chưa phân Team') name, COALESCE(t.color, '#94a3b8') color, COUNT(*) orders, ROUND(SUM(a.earning), 2) earning
    FROM ${agg(tw)} a LEFT JOIN teams t ON t.id = a.team_id WHERE a.d BETWEEN ? AND ? GROUP BY t.id ORDER BY orders DESC`).all(...tw.args, r.from, r.to);
  let byGmail = [];
  try {
    k.connections = db.prepare('SELECT COUNT(*) n FROM google_connections').get().n; k.connections_ok = db.prepare("SELECT COUNT(*) n FROM google_connections WHERE oauth_status = 'connected'").get().n;
    byGmail = db.prepare(`SELECT g.id, g.display_name code, g.display_name name, CASE WHEN g.is_legacy THEN '#257de0' ELSE '#f47230' END color, COUNT(DISTINCT ${ORDER_KEY}) orders, ROUND(SUM(o.earning), 2) earning
      FROM orders o JOIN google_connections g ON g.id = COALESCE(o.gmail_connection_id, CASE WHEN o.source IN ('gmail','demo') THEN (SELECT id FROM google_connections WHERE is_legacy = 1) END)
      WHERE o.deleted_at IS NULL AND ${ORDER_DATE} BETWEEN ? AND ?${tw.sql} GROUP BY g.id ORDER BY orders DESC`).all(r.from, r.to, ...tw.args);
  } catch { /* chưa migration v7 */ }
  return { range: r, kpis: k, days, byTeam, byGmail, performance: teamPerformance(db, r, team), attention: attention(db, team) };
}
export function teamPerformance(db, r, team) {
  const teams = db.prepare(`SELECT * FROM teams WHERE status <> 'archived'${team && team !== 'all' && team !== 'none' ? ' AND id = ?' : ''} ORDER BY code`).all(...(team && team !== 'all' && team !== 'none' ? [Number(team)] : []));
  return teams.map(t => {
    const tw = { sql: ' AND o.team_id = ?', args: [t.id] };
    const o = db.prepare(`SELECT COUNT(*) orders, ROUND(SUM(earning), 2) earning, COUNT(earning) we FROM ${agg(tw)} WHERE d BETWEEN ? AND ?`).get(t.id, r.from, r.to);
    const st = Object.fromEntries(db.prepare(`SELECT st, COUNT(*) n FROM ${agg(tw)} WHERE d BETWEEN ? AND ? GROUP BY st`).all(t.id, r.from, r.to).map(x => [x.st, x.n]));
    const done = (st.synced || 0) + (st.error || 0) + (st.review || 0);
    return { id: t.id, code: t.code, name: t.name, color: t.color, leader: t.leader, status: t.status,
      sellers: db.prepare("SELECT COUNT(*) n FROM sellers WHERE team_id = ? AND status = 'active'").get(t.id).n,
      accounts: db.prepare('SELECT COUNT(*) n FROM accounts WHERE team_id = ? AND enabled = 1 AND archived_at IS NULL').get(t.id).n,
      orders: o.orders, earning: o.we ? o.earning : null, synced: st.synced || 0, pending: st.pending || 0, failed: (st.error || 0), review: st.review || 0,
      rate: done ? Math.round((st.synced || 0) * 1000 / done) / 10 : null, last_sync: t.last_success, dest_active: !!t.dest_active, auto_sync: !!t.auto_sync, paused: t.paused, sync_enabled: !!t.sync_enabled,
      sheet_url: t.sheet_spreadsheet_id ? `https://docs.google.com/spreadsheets/d/${t.sheet_spreadsheet_id}/edit#gid=${t.sheet_gid ?? 0}` : null };
  });
}
// "Cần xử lý ngay" — từ dữ liệu thật
export function attention(db, team) {
  const out = []; const add = (kind, n, title, link, level = 'warn') => { if (n) out.push({ kind, n, title, link, level }); };
  const tw = teamWhere(team);
  const all = !team || team === 'all';
  if (all) add('unknown_account', db.prepare("SELECT COUNT(*) n FROM inbound_labels WHERE status = 'needs_review' AND account_id IS NULL").get().n, 'Email không xác định được Account', '/review?group=unknown_account', 'error');
  const hasTeams = db.prepare("SELECT 1 FROM teams WHERE status <> 'archived'").get();
  if (all && hasTeams) add('account_no_team', db.prepare('SELECT COUNT(*) n FROM accounts WHERE team_id IS NULL AND enabled = 1 AND archived_at IS NULL').get().n, 'Account chưa có Team', '/accounts?team=none');
  if (hasTeams) add('order_no_team', db.prepare("SELECT COUNT(*) n FROM orders o WHERE o.deleted_at IS NULL AND o.team_id IS NULL AND o.created_at >= COALESCE((SELECT MIN(created_at) FROM teams), '9999')").get().n, 'Đơn mới chưa phân Team', '/review?group=missing_team', 'error');
  add('paused', db.prepare(`SELECT COUNT(*) n FROM teams t WHERE t.status = 'active' AND t.paused IS NOT NULL${all ? '' : team === 'none' ? ' AND 0' : ' AND t.id = ?'}`).get(...(all || team === 'none' ? [] : [Number(team)])).n, 'Team bị tạm dừng đồng bộ (quyền/Template)', '/sync', 'error');
  add('sync_failed', db.prepare(`SELECT COUNT(DISTINCT s.local_order_id) n FROM o27_sync s JOIN orders o ON o.id = s.local_order_id WHERE s.synchronization_status = 'error'${tw.sql}`).get(...tw.args).n, 'Sync thất bại', '/sync?status=error', 'error');
  add('sync_review', db.prepare(`SELECT COUNT(DISTINCT s.local_order_id) n FROM o27_sync s JOIN orders o ON o.id = s.local_order_id WHERE s.synchronization_status IN ('review','duplicate')${tw.sql}`).get(...tw.args).n, 'Đơn cần kiểm tra (trùng / xung đột)', '/review?group=sync');
  add('stuck', db.prepare(`SELECT COUNT(DISTINCT s.local_order_id) n FROM o27_sync s JOIN orders o ON o.id = s.local_order_id WHERE s.synchronization_status IN ('pending','writing','verify') AND s.updated_at < ?${tw.sql}`).get(new Date(Date.now() - 30 * 60000).toISOString(), ...tw.args).n, 'Hàng chờ bị tồn lâu (> 30 phút)', '/sync?status=pending');
  add('drive_failed', db.prepare(`SELECT COUNT(*) n FROM mockups m JOIN orders o ON o.id = m.order_id WHERE m.mockup_front_upload_status = 'failed' AND m.mockup_front_error LIKE '%Drive%'${tw.sql}`).get(...tw.args).n, 'Google Drive upload lỗi', '/review?group=drive');
  if (all) add('label_error', db.prepare("SELECT COUNT(*) n FROM inbound_labels WHERE status IN ('error','partial')").get().n, 'Label không đọc được / lỗi xử lý', '/review?group=label', 'error');
  if (all) add('label_dup', db.prepare("SELECT COUNT(*) n FROM inbound_labels WHERE status = 'duplicate' AND received_at >= ?").get(new Date(Date.now() - 7 * DAY).toISOString()).n, 'Label trùng (7 ngày)', '/inbox');
  return out;
}
