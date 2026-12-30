// Multi-Team: Team → Seller → Account (→ Order snapshot). Quản lý, lịch sử phân công, import CSV, migration, nhật ký, thông báo.
// Mọi thao tác là ADDITIVE: không xoá vĩnh viễn Team/Seller/Account có dữ liệu (dùng archive).
import crypto from 'node:crypto';
import { tx } from '../db.js';

const now = () => new Date().toISOString();
export const TEAM_CODE_RE = /^[A-Za-z0-9_-]{1,20}$/;
export const SHEET_ID_RE = /^[\w-]{20,100}$/;
export const FOLDER_ID_RE = /^[\w-]{10,100}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const err = (m, code) => Object.assign(new Error(m), { status: 400, code });

// ---------- Nhật ký & thông báo ----------
const SENSITIVE = /token|secret|password|authorization/i;
export function activity(db, action, { team_id = null, account_id = null, order_id = null, result = 'ok', error_code = null, details = null } = {}) {
  const d = details && typeof details === 'object' ? Object.fromEntries(Object.entries(details).filter(([k]) => !SENSITIVE.test(k))) : details;
  db.prepare('INSERT INTO activity_logs(at, action, team_id, account_id, order_id, result, error_code, details) VALUES (?,?,?,?,?,?,?,?)')
    .run(now(), action, team_id, account_id, order_id, result, error_code, d === null || d === undefined ? null : JSON.stringify(d).slice(0, 4000));
}
// Gộp theo key: cùng nguyên nhân chỉ một thông báo (tăng count), tự mở lại nếu tái diễn
export function notify(db, key, { level = 'warn', title, message = '', team_id = null, link = null }) {
  const cur = db.prepare('SELECT * FROM notifications WHERE key = ?').get(key);
  if (!cur) { db.prepare('INSERT INTO notifications(key, level, title, message, team_id, link, count, first_at, last_at) VALUES (?,?,?,?,?,?,1,?,?)').run(key, level, title, message, team_id, link, now(), now()); return; }
  if (cur.resolved_at) db.prepare('UPDATE notifications SET level = ?, title = ?, message = ?, link = ?, count = 1, first_at = ?, last_at = ?, read_at = NULL, resolved_at = NULL WHERE id = ?').run(level, title, message, link, now(), now(), cur.id);
  else if (cur.message !== message || cur.title !== title) db.prepare('UPDATE notifications SET level = ?, title = ?, message = ?, link = ?, count = count + 1, last_at = ? WHERE id = ?').run(level, title, message, link, now(), cur.id);
}
export function resolveNotification(db, key) { db.prepare('UPDATE notifications SET resolved_at = ? WHERE key = ? AND resolved_at IS NULL').run(now(), key); }

// ---------- Teams ----------
export function parseSheetUrl(u) {
  const s = String(u || ''); const m = s.match(/\/spreadsheets\/d\/([\w-]{20,100})/); const g = s.match(/[#&?]gid=(\d+)/);
  return { id: m?.[1] || (SHEET_ID_RE.test(s.trim()) ? s.trim() : null), gid: g ? Number(g[1]) : null };
}
export function parseFolderUrl(u) { const s = String(u || '').trim(); const m = s.match(/\/folders\/([\w-]{10,100})/); return m?.[1] || (FOLDER_ID_RE.test(s) ? s : null); }
export const getTeam = (db, id) => db.prepare('SELECT * FROM teams WHERE id = ?').get(Number(id));
export function listTeams(db, { includeArchived = false } = {}) {
  return db.prepare(`SELECT * FROM teams ${includeArchived ? '' : "WHERE status <> 'archived'"} ORDER BY status = 'archived', code`).all();
}
const CONN_FIELDS = ['gmail_connection_id', 'drive_connection_id', 'sheets_connection_id'];
const TEAM_FIELDS = ['gmail_connection_id', 'drive_connection_id', 'sheets_connection_id', 'drive_folder_name', 'mapping_note', 'code', 'name', 'leader', 'color', 'description', 'status', 'intake_enabled', 'sync_enabled', 'sheet_spreadsheet_id', 'sheet_gid', 'sheet_name', 'sheet_team_value',
  'drive_enabled', 'drive_root_id', 'drive_label_id', 'drive_mockup_id', 'upload_label', 'upload_mockup', 'retry_max', 'warn_pending_minutes', 'notes'];
const BOOL = new Set(['intake_enabled', 'sync_enabled', 'drive_enabled', 'upload_label', 'upload_mockup']);
function normTeam(db, data, cur = {}) {
  const t = {};
  for (const k of TEAM_FIELDS) if (k in data) t[k] = data[k];
  if ('sheet_url' in data && data.sheet_url) { const p = parseSheetUrl(data.sheet_url); if (!p.id) throw err('Spreadsheet URL không hợp lệ'); t.sheet_spreadsheet_id = p.id; if (p.gid !== null && !('sheet_gid' in data && data.sheet_gid !== '' && data.sheet_gid !== null)) t.sheet_gid = p.gid; }
  for (const k of ['drive_root_id', 'drive_label_id', 'drive_mockup_id']) if (k in t) { const v = t[k] ? parseFolderUrl(t[k]) : null; if (t[k] && !v) throw err(`Folder ID không hợp lệ (${k})`); t[k] = v; }
  if ('code' in t) { t.code = clean(t.code, 20).toUpperCase(); if (!TEAM_CODE_RE.test(t.code)) throw err('Team Code chỉ gồm chữ, số, - và _ (tối đa 20 ký tự)'); }
  if ('name' in t) { t.name = clean(t.name, 80); if (!t.name) throw err('Thiếu Team Name'); }
  for (const k of ['leader', 'description', 'notes', 'sheet_team_value', 'sheet_name']) if (k in t) t[k] = clean(t[k], k === 'notes' || k === 'description' ? 2000 : 120);
  if ('color' in t && !/^#[0-9a-f]{6}$/i.test(t.color)) throw err('Màu không hợp lệ (dạng #RRGGBB)');
  if ('status' in t && !['active', 'inactive', 'archived'].includes(t.status)) throw err('Trạng thái không hợp lệ');
  if ('sheet_spreadsheet_id' in t) { t.sheet_spreadsheet_id = t.sheet_spreadsheet_id ? String(t.sheet_spreadsheet_id).trim() : null; if (t.sheet_spreadsheet_id && !SHEET_ID_RE.test(t.sheet_spreadsheet_id)) throw err('Spreadsheet ID không hợp lệ'); }
  if ('sheet_gid' in t) t.sheet_gid = t.sheet_gid === '' || t.sheet_gid === null || t.sheet_gid === undefined ? null : Number(t.sheet_gid);
  if ('sheet_gid' in t && t.sheet_gid !== null && !Number.isInteger(t.sheet_gid)) throw err('Worksheet GID không hợp lệ');
  for (const k of CONN_FIELDS) if (k in t) { t[k] = t[k] ? String(t[k]) : null; if (t[k] && !db.prepare('SELECT 1 FROM google_connections WHERE id = ?').get(t[k])) throw err(`Google connection ${t[k]} không tồn tại`); }
  for (const k of ['drive_folder_name', 'mapping_note']) if (k in t) t[k] = t[k] ? clean(t[k], k === 'mapping_note' ? 500 : 80) : null;
  for (const k of BOOL) if (k in t) t[k] = t[k] ? 1 : 0;
  for (const k of ['retry_max', 'warn_pending_minutes']) if (k in t) { t[k] = Math.max(1, Math.min(1000, Number(t[k]) || 1)); }
  // Chặn trùng nơi ghi giữa hai Team (trừ khi Admin xác nhận đặc biệt)
  const sid = t.sheet_spreadsheet_id ?? cur.sheet_spreadsheet_id; const gid = 'sheet_gid' in t ? t.sheet_gid : cur.sheet_gid;
  if (sid && !data.allow_shared_destination) {
    const dup = db.prepare("SELECT code FROM teams WHERE sheet_spreadsheet_id = ? AND (sheet_gid IS ? OR ? IS NULL OR sheet_gid IS NULL) AND id <> ? AND status <> 'archived'").get(sid, gid, gid, cur.id || 0);
    if (dup) throw err(`Spreadsheet này đang là nơi ghi của Team ${dup.code} — không dùng chung nơi ghi giữa hai Team`, 'DUPLICATE_DESTINATION');
  }
  return t;
}
export function createTeam(db, data) {
  const t = normTeam(db, data);
  if (!t.code || !t.name) throw err('Cần Team Code và Team Name');
  if (db.prepare('SELECT 1 FROM teams WHERE code = ?').get(t.code)) throw err(`Team Code ${t.code} đã tồn tại`);
  const keys = Object.keys(t);
  const id = Number(db.prepare(`INSERT INTO teams(${keys.join(',')}, created_at, updated_at) VALUES (${keys.map(() => '?').join(',')}, ?, ?)`).run(...keys.map(k => t[k]), now(), now()).lastInsertRowid);
  activity(db, 'team.create', { team_id: id, details: { code: t.code, name: t.name } });
  return getTeam(db, id);
}
export function updateTeam(db, id, data) {
  const cur = getTeam(db, id); if (!cur) throw err('Không tìm thấy Team');
  const t = normTeam(db, data, cur);
  if ('code' in t && t.code !== cur.code && db.prepare('SELECT 1 FROM teams WHERE code = ? AND id <> ?').get(t.code, cur.id)) throw err(`Team Code ${t.code} đã tồn tại`);
  const destChanged = ('sheet_spreadsheet_id' in t && t.sheet_spreadsheet_id !== cur.sheet_spreadsheet_id) || ('sheet_gid' in t && t.sheet_gid !== cur.sheet_gid) || ('sheet_name' in t && t.sheet_name !== cur.sheet_name) || ('sheets_connection_id' in t && t.sheets_connection_id !== cur.sheets_connection_id);
  if ('mapping_note' in t && t.mapping_note !== cur.mapping_note) t.mapping_confirmed_at = null;
  if (destChanged) Object.assign(t, { dest_active: 0, confirmed_at: null, confirmed_dest: null, sheet_template: null, sheet_check: null, auto_sync: 0, paused: null }); // đổi nơi ghi → phải kiểm tra & xác nhận lại
  const driveChanged = ['drive_root_id', 'drive_label_id', 'drive_mockup_id'].some(k => k in t && t[k] !== cur[k]);
  const keys = Object.keys(t); if (!keys.length) return cur;
  for (const k of CONN_FIELDS) if (k in t && t[k] !== cur[k]) db.prepare('INSERT INTO team_connection_history(team_id, field, from_value, to_value, note, created_at) VALUES (?,?,?,?,?,?)').run(cur.id, k, cur[k] ?? null, t[k], String(data.connection_note || ''), now());
  db.prepare(`UPDATE teams SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map(k => t[k]), now(), cur.id);
  // Đổi tên Team: tên hiển thị trên Account/đơn MỚI dùng tên mới; đơn cũ giữ snapshot
  if ('name' in t && t.name !== cur.name) db.prepare('UPDATE accounts SET team = ? WHERE team_id = ?').run(t.name, cur.id);
  activity(db, destChanged ? 'team.destination_change' : driveChanged ? 'team.drive_change' : 'team.update', { team_id: cur.id, details: Object.fromEntries(keys.filter(k => k !== 'sheet_template' && k !== 'sheet_check').map(k => [k, t[k]])) });
  return getTeam(db, cur.id);
}
export function archiveTeam(db, id) {
  const cur = getTeam(db, id); if (!cur) throw err('Không tìm thấy Team');
  const acc = db.prepare('SELECT COUNT(*) n FROM accounts WHERE team_id = ? AND enabled = 1 AND archived_at IS NULL').get(cur.id).n;
  if (acc) throw err(`Team ${cur.code} còn ${acc} Account đang hoạt động — chuyển các Account sang Team khác trước khi archive`, 'ACTIVE_ACCOUNTS');
  db.prepare("UPDATE teams SET status = 'archived', dest_active = 0, auto_sync = 0, archived_at = ?, updated_at = ? WHERE id = ?").run(now(), now(), cur.id);
  activity(db, 'team.archive', { team_id: cur.id, details: { code: cur.code } });
  return getTeam(db, cur.id);
}

// ---------- Sellers ----------
export const getSeller = (db, id) => db.prepare('SELECT * FROM sellers WHERE id = ?').get(Number(id));
export function nextSellerCode(db) { const n = db.prepare("SELECT COUNT(*) n FROM sellers").get().n; let i = n + 1; for (;;) { const c = `S${String(i).padStart(3, '0')}`; if (!db.prepare('SELECT 1 FROM sellers WHERE code = ?').get(c)) return c; i++; } }
export function createSeller(db, data) {
  const name = clean(data.name, 80); if (!name) throw err('Thiếu Seller Name');
  const code = clean(data.code, 30).toUpperCase() || nextSellerCode(db);
  if (!/^[A-Z0-9_-]{1,30}$/.test(code)) throw err('Seller Code chỉ gồm chữ, số, - và _');
  if (db.prepare('SELECT 1 FROM sellers WHERE code = ?').get(code)) throw err(`Seller Code ${code} đã tồn tại`);
  const team = data.team_id ? getTeam(db, data.team_id) : null; if (data.team_id && !team) throw err('Team không tồn tại');
  const email = clean(data.contact_email, 120); if (email && !EMAIL_RE.test(email)) throw err('Email liên hệ không hợp lệ');
  const id = Number(db.prepare('INSERT INTO sellers(code, name, team_id, contact_email, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?)').run(code, name, team?.id ?? null, email, clean(data.notes, 2000), now(), now()).lastInsertRowid);
  activity(db, 'seller.create', { team_id: team?.id ?? null, details: { code, name } });
  return getSeller(db, id);
}
export function updateSeller(db, id, data) {
  const cur = getSeller(db, id); if (!cur) throw err('Không tìm thấy Seller');
  const p = {};
  if ('name' in data) { p.name = clean(data.name, 80); if (!p.name) throw err('Thiếu Seller Name'); }
  if ('contact_email' in data) { p.contact_email = clean(data.contact_email, 120); if (p.contact_email && !EMAIL_RE.test(p.contact_email)) throw err('Email liên hệ không hợp lệ'); }
  if ('notes' in data) p.notes = clean(data.notes, 2000);
  const keys = Object.keys(p);
  if (keys.length) db.prepare(`UPDATE sellers SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map(k => p[k]), now(), cur.id);
  if (p.name && p.name !== cur.name) db.prepare('UPDATE accounts SET seller = ? WHERE seller_id = ?').run(p.name, cur.id);
  if ('team_id' in data && Number(data.team_id || 0) !== Number(cur.team_id || 0)) transferSeller(db, cur.id, data.team_id, data.note);
  activity(db, 'seller.update', { team_id: cur.team_id, details: p });
  return getSeller(db, cur.id);
}
// Chuyển Seller sang Team khác: các Account của Seller đi theo (có lịch sử); đơn cũ giữ nguyên Team
export function transferSeller(db, id, teamId, note = '') {
  const s = getSeller(db, id); if (!s) throw err('Không tìm thấy Seller');
  const team = teamId ? getTeam(db, teamId) : null; if (teamId && (!team || team.status === 'archived')) throw err('Team đích không hợp lệ');
  tx(db, () => {
    db.prepare('UPDATE sellers SET team_id = ?, updated_at = ? WHERE id = ?').run(team?.id ?? null, now(), s.id);
    for (const a of db.prepare('SELECT * FROM accounts WHERE seller_id = ?').all(s.id)) assignAccount(db, a.id, { team_id: team?.id ?? null, seller_id: s.id, note: note || `Chuyển Seller ${s.code}`, _inTx: true });
  });
  activity(db, 'seller.transfer', { team_id: team?.id ?? null, details: { seller: s.code, from_team_id: s.team_id, to_team_id: team?.id ?? null } });
}
export function archiveSeller(db, id) {
  const s = getSeller(db, id); if (!s) throw err('Không tìm thấy Seller');
  const n = db.prepare('SELECT COUNT(*) n FROM accounts WHERE seller_id = ? AND enabled = 1 AND archived_at IS NULL').get(s.id).n;
  if (n) throw err(`Seller ${s.code} còn ${n} Account đang hoạt động — gỡ hoặc chuyển Account trước`, 'ACTIVE_ACCOUNTS');
  db.prepare("UPDATE sellers SET status = 'archived', archived_at = ?, updated_at = ? WHERE id = ?").run(now(), now(), s.id);
  activity(db, 'seller.archive', { team_id: s.team_id, details: { code: s.code } });
}

// ---------- Accounts ----------
export const getAccount = (db, id) => db.prepare('SELECT * FROM accounts WHERE id = ?').get(String(id));
// Gán Team/Seller cho Account (mỗi Account chỉ một Team hoạt động). Đơn đã có giữ nguyên Team (snapshot); đơn mới dùng mapping mới.
export function assignAccount(db, id, { team_id, seller_id, note = '', _inTx = false } = {}) {
  const a = getAccount(db, id); if (!a) throw err('Không tìm thấy Account');
  const seller = seller_id ? getSeller(db, seller_id) : null; if (seller_id && !seller) throw err('Seller không tồn tại');
  let teamId = team_id === undefined ? (seller?.team_id ?? a.team_id) : team_id ? Number(team_id) : null;
  const team = teamId ? getTeam(db, teamId) : null; if (teamId && !team) throw err('Team không tồn tại');
  if (team?.status === 'archived') throw err('Không gán vào Team đã archive');
  if (seller && seller.team_id && team && seller.team_id !== team.id) throw err(`Seller ${seller.name} thuộc Team khác — chọn Seller của Team ${team.name}`, 'SELLER_TEAM_MISMATCH');
  const sId = seller_id === undefined ? a.seller_id : seller?.id ?? null;
  const sObj = sId ? getSeller(db, sId) : null;
  if (sObj && team && sObj.team_id && sObj.team_id !== team.id) throw err('Seller hiện tại không thuộc Team mới — chọn lại Seller', 'SELLER_TEAM_MISMATCH');
  if (Number(a.team_id || 0) === Number(team?.id || 0) && Number(a.seller_id || 0) === Number(sId || 0)) return a;
  const run = () => {
    db.prepare('INSERT INTO account_assignment_history(account_id, from_team_id, to_team_id, from_seller_id, to_seller_id, effective_at, note, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(a.id, a.team_id ?? null, team?.id ?? null, a.seller_id ?? null, sId ?? null, now(), clean(note, 300), now());
    // Giữ cột chữ cũ (team/seller) đồng bộ để trang Order/Order 2027 hiện đúng
    db.prepare('UPDATE accounts SET team_id = ?, seller_id = ?, team = ?, seller = ? WHERE id = ?').run(team?.id ?? null, sId ?? null, team ? team.name : a.team, sObj ? sObj.name : a.seller, a.id);
  };
  _inTx ? run() : tx(db, run);
  activity(db, 'account.assign', { team_id: team?.id ?? null, account_id: a.id, details: { from_team_id: a.team_id, to_team_id: team?.id ?? null, from_seller_id: a.seller_id, to_seller_id: sId ?? null } });
  return getAccount(db, a.id);
}
export function createAccount(db, data) {
  const acc_name = clean(data.acc_name, 60); if (!acc_name) throw err('Thiếu Account Name');
  const source_email = clean(data.source_email ?? data.icloud_email, 120).toLowerCase(); const alias = clean(data.alias ?? data.gmail_alias, 120).toLowerCase();
  if (source_email && !EMAIL_RE.test(source_email)) throw err('Email iCloud không hợp lệ');
  if (alias && !EMAIL_RE.test(alias)) throw err('Gmail alias không hợp lệ');
  if (source_email && db.prepare('SELECT 1 FROM accounts WHERE lower(source_email) = ?').get(source_email)) throw err(`Email iCloud ${source_email} đã có`, 'DUP_ICLOUD');
  if (alias && db.prepare("SELECT 1 FROM accounts WHERE lower(alias) = ? AND alias LIKE '%+%'").get(alias)) throw err(`Gmail alias ${alias} đã gắn với Account khác`, 'DUP_ALIAS');
  const id = 'A' + crypto.randomBytes(6).toString('hex'); // định danh nội bộ bất biến
  db.prepare('INSERT INTO accounts(id, source_email, alias, team, seller, acc_name, enabled, activation_time, created_at, poshmark_username) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, source_email, alias, '', '', acc_name, data.enabled === false ? 0 : 1, data.activation_time || now(), now(), clean(data.poshmark_username, 60));
  activity(db, 'account.create', { account_id: id, details: { acc_name } });
  if (data.team_id || data.seller_id) assignAccount(db, id, { team_id: data.team_id || undefined, seller_id: data.seller_id || undefined, note: 'Tạo Account' });
  return getAccount(db, id);
}
export function updateAccount(db, id, data) {
  const a = getAccount(db, id); if (!a) throw err('Không tìm thấy Account');
  const p = {};
  if ('acc_name' in data) { p.acc_name = clean(data.acc_name, 60); if (!p.acc_name) throw err('Thiếu Account Name'); }
  if ('poshmark_username' in data) p.poshmark_username = clean(data.poshmark_username, 60);
  if ('source_email' in data) { p.source_email = clean(data.source_email, 120).toLowerCase(); if (p.source_email && !EMAIL_RE.test(p.source_email)) throw err('Email iCloud không hợp lệ'); if (p.source_email && db.prepare('SELECT 1 FROM accounts WHERE lower(source_email) = ? AND id <> ?').get(p.source_email, a.id)) throw err('Email iCloud đã có'); }
  if ('alias' in data) { p.alias = clean(data.alias, 120).toLowerCase(); if (p.alias && !EMAIL_RE.test(p.alias)) throw err('Gmail alias không hợp lệ'); if (p.alias && p.alias.includes('+') && db.prepare('SELECT 1 FROM accounts WHERE lower(alias) = ? AND id <> ?').get(p.alias, a.id)) throw err('Gmail alias đã gắn với Account khác'); }
  if ('enabled' in data) p.enabled = data.enabled ? 1 : 0;
  if (data.activation_time) { const d = new Date(data.activation_time); if (isNaN(d)) throw err('Thời điểm kích hoạt không hợp lệ'); p.activation_time = d.toISOString(); }
  const keys = Object.keys(p);
  if (keys.length) db.prepare(`UPDATE accounts SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(k => p[k]), a.id);
  if (keys.length) activity(db, 'account.update', { team_id: a.team_id, account_id: a.id, details: p });
  if ('team_id' in data || 'seller_id' in data) assignAccount(db, a.id, { team_id: 'team_id' in data ? data.team_id : undefined, seller_id: 'seller_id' in data ? data.seller_id : undefined, note: data.note || '' });
  return getAccount(db, a.id);
}
export function bulkAssign(db, ids, { team_id, seller_id, note }) {
  const out = []; tx(db, () => { for (const id of ids) out.push(assignAccount(db, id, { team_id, seller_id, note, _inTx: true })); }); return out.length;
}
export const accountHistory = (db, id) => db.prepare(`SELECT h.*, tf.name from_team, tt.name to_team, sf.name from_seller, st.name to_seller FROM account_assignment_history h
  LEFT JOIN teams tf ON tf.id = h.from_team_id LEFT JOIN teams tt ON tt.id = h.to_team_id LEFT JOIN sellers sf ON sf.id = h.from_seller_id LEFT JOIN sellers st ON st.id = h.to_seller_id
  WHERE h.account_id = ? ORDER BY h.id DESC`).all(String(id));

// ---------- Import CSV (preview → apply) ----------
export const CSV_TEMPLATE = 'account_name,icloud_email,gmail_alias,seller_code,team_code';
export function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
export function importPreview(db, text) {
  const rows = parseCsv(text); if (!rows.length) throw err('File CSV trống');
  const head = rows[0].map(h => h.trim().toLowerCase());
  const need = CSV_TEMPLATE.split(','); const miss = need.filter(h => !head.includes(h)); if (miss.length) throw err(`Thiếu cột: ${miss.join(', ')} (mẫu: ${CSV_TEMPLATE})`);
  if (rows.length > 501) throw err('Tối đa 500 dòng mỗi lần import');
  const idx = Object.fromEntries(need.map(h => [h, head.indexOf(h)]));
  const seenE = new Set(), seenA = new Set();
  return rows.slice(1).map((r, i) => {
    const v = Object.fromEntries(need.map(h => [h, clean(r[idx[h]], 120)]));
    const errors = [];
    const email = v.icloud_email.toLowerCase(), alias = v.gmail_alias.toLowerCase();
    if (!v.account_name) errors.push('Thiếu account_name');
    if (email && !EMAIL_RE.test(email)) errors.push('Email iCloud không hợp lệ');
    if (alias && !EMAIL_RE.test(alias)) errors.push('Gmail alias không hợp lệ');
    if (email && (seenE.has(email) || db.prepare('SELECT 1 FROM accounts WHERE lower(source_email) = ?').get(email))) errors.push('Email iCloud trùng');
    if (alias && alias.includes('+') && (seenA.has(alias) || db.prepare('SELECT 1 FROM accounts WHERE lower(alias) = ?').get(alias))) errors.push('Gmail alias trùng');
    if (v.account_name && db.prepare('SELECT 1 FROM accounts WHERE lower(acc_name) = lower(?)').get(v.account_name)) errors.push('Account đã tồn tại (không ghi đè)');
    const team = v.team_code ? db.prepare("SELECT * FROM teams WHERE code = ? AND status <> 'archived'").get(v.team_code.toUpperCase()) : null;
    if (v.team_code && !team) errors.push(`Team ${v.team_code} không tồn tại`);
    const seller = v.seller_code ? db.prepare("SELECT * FROM sellers WHERE code = ? AND status <> 'archived'").get(v.seller_code.toUpperCase()) : null;
    if (v.seller_code && !seller) errors.push(`Seller ${v.seller_code} không tồn tại`);
    if (seller && team && seller.team_id && seller.team_id !== team.id) errors.push(`Seller ${seller.code} không thuộc Team ${team.code}`);
    if (email) seenE.add(email); if (alias) seenA.add(alias);
    return { line: i + 2, ...v, team_id: team?.id ?? null, seller_id: seller?.id ?? null, errors, ok: !errors.length };
  });
}
export function importApply(db, text) {
  const rows = importPreview(db, text); const created = [];
  tx(db, () => { for (const r of rows.filter(x => x.ok)) created.push(createAccount(db, { acc_name: r.account_name, source_email: r.icloud_email, alias: r.gmail_alias, team_id: r.team_id, seller_id: r.seller_id }).id); });
  activity(db, 'account.import', { details: { created: created.length, skipped: rows.length - created.length } });
  return { created: created.length, skipped: rows.filter(x => !x.ok).length, rows };
}

// ---------- Migration dữ liệu cũ (xem trước → áp dụng, chỉ dùng dữ liệu đã xác minh trong DB) ----------
export function migrationPreview(db) {
  const accounts = db.prepare('SELECT * FROM accounts').all();
  const groups = new Map();
  for (const a of accounts) { const t = (a.team || '').trim(); if (!t) continue; const g = groups.get(t) || { team: t, sellers: new Map(), accounts: [] }; g.accounts.push(a); const s = (a.seller || '').trim(); if (s) g.sellers.set(s, (g.sellers.get(s) || 0) + 1); groups.set(t, g); }
  const exists = db.prepare('SELECT 1 FROM teams WHERE lower(name) = lower(?) OR code = ?');
  const teams = [...groups.values()].map(g => ({ name: g.team, code: g.team.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'D').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 20) || 'TEAM',
    sellers: [...g.sellers.entries()].map(([name, n]) => ({ name, accounts: n })), accounts: g.accounts.length, exists: !!exists.get(g.team, g.team.toUpperCase()) }));
  const orders = db.prepare('SELECT COUNT(*) n FROM orders WHERE deleted_at IS NULL').get().n;
  const synced = db.prepare("SELECT COUNT(DISTINCT local_order_id) n FROM o27_sync WHERE synchronization_status = 'synced'").get().n + db.prepare("SELECT COUNT(*) n FROM sheet_sync WHERE status = 'synced'").get().n;
  const noTeam = accounts.filter(a => !(a.team || '').trim()).map(a => a.acc_name);
  const noSeller = accounts.filter(a => (a.team || '').trim() && !(a.seller || '').trim()).map(a => a.acc_name);
  const orderTeams = db.prepare("SELECT o.team, COUNT(*) n, SUM(CASE WHEN a.team = o.team THEN 1 ELSE 0 END) verified FROM orders o LEFT JOIN accounts a ON a.id = o.account_id WHERE o.deleted_at IS NULL GROUP BY o.team").all();
  return { accounts: accounts.length, sellers: [...groups.values()].reduce((n, g) => n + g.sellers.size, 0), teams, orders, synced, noTeam, ambiguous: noSeller, orderTeams,
    alreadyMapped: accounts.filter(a => a.team_id).length, destinations: { order2027: null, t12: null } };
}
export function migrationApply(db, { teams: chosen } = {}) {
  const pv = migrationPreview(db); const out = { teams: 0, sellers: 0, accounts: 0, orders: 0 };
  const want = chosen ? new Set(chosen) : new Set(pv.teams.map(t => t.name));
  tx(db, () => {
    for (const t of pv.teams.filter(x => want.has(x.name))) {
      let team = db.prepare('SELECT * FROM teams WHERE lower(name) = lower(?)').get(t.name);
      if (!team) { let code = t.code; let k = 2; while (db.prepare('SELECT 1 FROM teams WHERE code = ?').get(code)) code = `${t.code.slice(0, 17)}${k++}`; team = createTeam(db, { code, name: t.name, sheet_team_value: t.name }); out.teams++; }
      for (const s of t.sellers) {
        let seller = db.prepare('SELECT * FROM sellers WHERE team_id = ? AND name = ?').get(team.id, s.name);
        if (!seller) { seller = createSeller(db, { name: s.name, team_id: team.id }); out.sellers++; }
      }
      for (const a of db.prepare('SELECT * FROM accounts WHERE team = ? AND team_id IS NULL').all(t.name)) {
        const seller = a.seller ? db.prepare('SELECT * FROM sellers WHERE team_id = ? AND name = ?').get(team.id, a.seller) : null;
        assignAccount(db, a.id, { team_id: team.id, seller_id: seller?.id ?? null, note: 'Migration từ dữ liệu cũ', _inTx: true }); out.accounts++;
      }
      // Đơn cũ: chỉ gắn Team khi chữ Team của đơn trùng với Team của Account nguồn (đã xác minh); không đổi trạng thái đồng bộ
      out.orders += Number(db.prepare(`UPDATE orders SET team_id = ?, team_name_snapshot = COALESCE(team_name_snapshot, team),
        seller_id = (SELECT s.id FROM sellers s WHERE s.team_id = ? AND s.name = orders.seller), seller_name_snapshot = COALESCE(seller_name_snapshot, seller)
        WHERE team_id IS NULL AND team = ? AND account_id IN (SELECT id FROM accounts WHERE team_id = ?)`).run(team.id, team.id, t.name, team.id).changes);
    }
  });
  activity(db, 'migration.apply', { details: out });
  return out;
}

// ---------- Định tuyến đơn mới: snapshot Team/Seller của Account tại thời điểm nhận đơn ----------
export function stampOrder(db, orderId, account) {
  if (!account?.team_id) return null;
  const team = getTeam(db, account.team_id); const seller = account.seller_id ? getSeller(db, account.seller_id) : null;
  db.prepare('UPDATE orders SET team_id = ?, seller_id = ?, team_name_snapshot = ?, seller_name_snapshot = ?, team = ?, seller = COALESCE(?, seller), destination_key = ? WHERE id = ? AND team_id IS NULL')
    .run(team?.id ?? null, seller?.id ?? null, team?.name ?? null, seller?.name ?? null, team?.name ?? account.team, seller?.name ?? null, team?.sheet_spreadsheet_id ? `${team.sheet_spreadsheet_id}:${team.sheet_gid}` : null, orderId);
  return team;
}

// Xoá Account: bắt buộc gõ đúng tên Account. Có đơn/nhãn đã nhận → KHÔNG xoá cứng (giữ lịch sử đơn), chỉ ẩn (archive) + tắt.
// Chưa từng có đơn/nhãn → xoá hẳn (kèm lịch sử gán Team của chính Account đó). Nhật ký hoạt động giữ lại.
export function deleteAccount(db, id, { confirm } = {}) {
  const a = db.prepare('SELECT * FROM accounts WHERE id = ?').get(String(id)); if (!a) throw err('Không tìm thấy Account');
  if (String(confirm || '').trim() !== a.acc_name) throw err(`Gõ đúng tên Account "${a.acc_name}" để xác nhận xoá`);
  const orders = db.prepare('SELECT COUNT(*) n FROM orders WHERE account_id = ?').get(a.id).n;
  const labels = db.prepare('SELECT COUNT(*) n FROM inbound_labels WHERE account_id = ?').get(a.id).n;
  if (orders || labels) {
    db.prepare('UPDATE accounts SET archived_at = COALESCE(archived_at, ?), enabled = 0 WHERE id = ?').run(now(), a.id);
    activity(db, 'account.delete_archived', { team_id: a.team_id, account_id: a.id, details: { acc_name: a.acc_name, orders, labels } });
    return { mode: 'archived', orders, labels };
  }
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM account_assignment_history WHERE account_id = ?').run(a.id);
    db.prepare('DELETE FROM accounts WHERE id = ?').run(a.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  activity(db, 'account.delete', { team_id: a.team_id, account_id: a.id, details: { acc_name: a.acc_name, source_email: a.source_email, alias: a.alias } });
  return { mode: 'deleted' };
}
