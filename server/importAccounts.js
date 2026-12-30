// Import Account từ CSV (v2): xem trước → áp dụng. KHÔNG ghi đè Account có sẵn, KHÔNG bật theo dõi Gmail, KHÔNG đồng bộ đơn lịch sử.
// Cột: account_name, team_code, seller_code, icloud_email, gmail_alias (BOM UTF-8 được hỗ trợ; thứ tự cột tuỳ ý).
// team_code / seller_code nhận MÃ hoặc TÊN (giữ nguyên dấu: "Trâm" ≠ "Trân").
// gmail_alias dùng chung (vd. một Gmail trung tâm) KHÔNG phải lỗi; Gmail thực tế lấy theo Gmail connection của Team.
import { tx } from './db.js';
import { parseCsv, createAccount, activity } from './mt/service.js';
import { getConnection, legacyConnection } from './connections.js';

export const CSV_HEADERS = ['account_name', 'team_code', 'seller_code', 'icloud_email', 'gmail_alias'];
export const CSV_TEMPLATE = CSV_HEADERS.join(',') + '\nTG24,Diệu,Diệu,example@icloud.com,central@gmail.com\n';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const KNOWN_DOMAINS = ['icloud.com', 'me.com', 'mac.com', 'privaterelay.appleid.com', 'gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com'];
const nfc = s => String(s ?? '').normalize('NFC').replace(/[​-‍﻿]/g, '').trim();
const key = s => nfc(s).toLowerCase();                  // so khớp KHÔNG bỏ dấu
const nameKey = s => key(s).replace(/\s+/g, '');         // "SE 21" ≡ "SE21"

function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
// Tên miền gần giống tên miền quen thuộc (vd. ciloud.com) → nghi sai chính tả. KHÔNG tự sửa.
export function suspiciousDomain(email) {
  const dom = String(email).split('@')[1]?.toLowerCase(); if (!dom || KNOWN_DOMAINS.includes(dom)) return null;
  const near = KNOWN_DOMAINS.find(k => lev(dom, k) <= 2); return near ? { domain: dom, suggestion: near } : null;
}

function findTeam(db, v) {
  const k = key(v); if (!k) return null;
  const teams = db.prepare("SELECT * FROM teams WHERE status <> 'archived'").all();
  const hit = teams.filter(t => key(t.code) === k || key(t.name) === k || key(t.sheet_team_value) === k || key(`team ${t.name}`) === k || key(t.drive_folder_name) === k);
  return hit.length === 1 ? hit[0] : null; // mơ hồ → không đoán
}
function findSeller(db, teamId, v) {
  const k = key(v); if (!k || !teamId) return null;
  const hit = db.prepare("SELECT * FROM sellers WHERE team_id = ? AND status <> 'archived'").all(teamId).filter(s => key(s.code) === k || key(s.name) === k);
  return hit.length === 1 ? hit[0] : null;
}
const connEmail = c => (c ? c.verified_email || c.expected_email || '' : '');

// Trạng thái: new (sẽ tạo) · existing (đã có — bỏ qua) · conflict (trùng một phần — bỏ qua) · review (tạo ở trạng thái Cần kiểm tra, tắt) · invalid (không tạo)
export function previewImport(db, text) {
  const rows = parseCsv(String(text || '').replace(/^﻿/, ''));
  if (!rows.length) throw Object.assign(new Error('File CSV trống'), { status: 400 });
  const head = rows[0].map(h => key(h).replace(/\s+/g, '_'));
  const miss = CSV_HEADERS.filter(h => !head.includes(h));
  if (miss.length) throw Object.assign(new Error(`Thiếu cột: ${miss.join(', ')} (mẫu: ${CSV_HEADERS.join(',')})`), { status: 400 });
  if (rows.length > 1001) throw Object.assign(new Error('Tối đa 1000 dòng mỗi lần import'), { status: 400 });
  const idx = Object.fromEntries(CSV_HEADERS.map(h => [h, head.indexOf(h)]));
  const accounts = db.prepare('SELECT id, acc_name, source_email FROM accounts WHERE archived_at IS NULL').all();
  const byName = new Map(accounts.map(a => [nameKey(a.acc_name), a]));
  const byEmail = new Map(accounts.filter(a => a.source_email).map(a => [key(a.source_email), a]));
  const seenName = new Map(), seenEmail = new Map();
  const legacy = legacyConnection(db);

  const out = rows.slice(1).map((r, i) => {
    const v = Object.fromEntries(CSV_HEADERS.map(h => [h, nfc(r[idx[h]]).slice(0, 160)]));
    const line = i + 2; const issues = []; let status = 'new';
    const email = key(v.icloud_email); const alias = key(v.gmail_alias);
    const bump = s => { const order = ['new', 'review', 'conflict', 'existing', 'invalid']; if (order.indexOf(s) > order.indexOf(status)) status = s; };
    if (!v.account_name) { issues.push('Thiếu account_name'); bump('invalid'); }
    if (!email) { issues.push('Thiếu email iCloud — cần bổ sung'); bump('review'); }
    else if (!EMAIL_RE.test(email)) { issues.push('Email iCloud sai định dạng'); bump('invalid'); }
    else { const s = suspiciousDomain(email); if (s) { issues.push(`Tên miền "${s.domain}" nghi sai chính tả (có phải ${s.suggestion}?) — Admin sửa và xác nhận, hệ thống không tự sửa`); bump('review'); } }
    if (alias && !EMAIL_RE.test(alias)) { issues.push('gmail_alias sai định dạng'); bump('review'); }
    // Trùng trong file
    if (v.account_name && seenName.has(nameKey(v.account_name))) { issues.push(`Trùng account_name với dòng ${seenName.get(nameKey(v.account_name))}`); bump('conflict'); }
    if (email && seenEmail.has(email)) { issues.push(`Trùng email iCloud với dòng ${seenEmail.get(email)}`); bump('conflict'); }
    if (v.account_name) seenName.set(nameKey(v.account_name), line); if (email) seenEmail.set(email, line);
    // Trùng với dữ liệu đã có: KHÔNG ghi đè
    const en = v.account_name ? byName.get(nameKey(v.account_name)) : null; const ee = email ? byEmail.get(email) : null;
    let existing_id = null;
    if (en && ee && en.id === ee.id) { existing_id = en.id; issues.push('Account đã có (cùng tên + email) — giữ nguyên, không ghi đè'); bump('existing'); }
    else {
      if (en) { issues.push(`Tên account đã có với email khác (${en.source_email || 'trống'})`); bump('conflict'); }
      if (ee) { issues.push(`Email iCloud đã thuộc account ${ee.acc_name}`); bump('conflict'); }
    }
    // Team / Seller
    const team = findTeam(db, v.team_code);
    if (!v.team_code) { issues.push('Thiếu team_code'); bump('review'); }
    else if (!team) { issues.push(`Team "${v.team_code}" không xác định`); bump('review'); }
    const seller = team ? findSeller(db, team.id, v.seller_code) : null;
    if (team && v.seller_code && !seller) { issues.push(`Seller "${v.seller_code}" không có trong Team ${team.name}`); bump('review'); }
    // Gmail thực tế = Gmail connection của Team (alias trong CSV chỉ để đối chiếu)
    const conn = team ? (team.gmail_connection_id ? getConnection(db, team.gmail_connection_id) : legacy) : null;
    const actual = connEmail(conn).toLowerCase();
    const override = !!(alias && actual && alias !== actual);
    if (team && !conn) { issues.push('Team chưa chọn Gmail connection'); bump('review'); }
    const dest = team?.sheet_spreadsheet_id ? { spreadsheet_id: team.sheet_spreadsheet_id, worksheet: team.sheet_name || 'SAN PM', gid: team.sheet_gid, team_value: team.sheet_team_value, active: !!team.dest_active } : null;
    return { line, ...v, status, issues, existing_id, team_id: team?.id ?? null, team_name: team?.name ?? null, seller_id: seller?.id ?? null, seller_name: seller?.name ?? null,
      gmail_csv: alias || null, gmail_actual: actual || null, gmail_connection_id: conn?.id ?? null, gmail_connection_name: conn?.display_name ?? null, override, destination: dest };
  });
  const count = s => out.filter(r => r.status === s).length;
  const teams = {}; for (const r of out) { const k = r.team_name || r.team_code || '(trống)'; teams[k] = (teams[k] || 0) + 1; }
  const sellers = new Set(out.filter(r => r.seller_code).map(r => key(r.seller_code))).size; // số seller_code khác nhau trong file
  return { rows: out, summary: { total: out.length, new: count('new'), existing: count('existing'), conflict: count('conflict'), review: count('review'), invalid: count('invalid'),
    override: out.filter(r => r.override).length, teams, team_count: Object.keys(teams).length, seller_count: sellers } };
}

// Áp dụng: tạo 'new' (bật, chưa nhận email) + 'review' (TẮT, review_status = needs_review). Bỏ qua existing/conflict/invalid.
// activation_time = lúc import (không kéo email lịch sử). Không bật theo dõi Gmail connection.
export function applyImport(db, text, { lines } = {}) {
  const pv = previewImport(db, text); const pick = lines ? new Set(lines.map(Number)) : null;
  const res = { created: 0, review: 0, skipped: 0, ids: [] };
  tx(db, () => {
    for (const r of pv.rows) {
      if (pick && !pick.has(r.line)) { res.skipped++; continue; }
      if (!['new', 'review'].includes(r.status) || !r.account_name) { res.skipped++; continue; }
      const a = createAccount(db, { acc_name: r.account_name, source_email: r.icloud_email || null, alias: r.gmail_alias || null, team_id: r.team_id, seller_id: r.seller_id });
      const isReview = r.status === 'review';
      db.prepare('UPDATE accounts SET gmail_connection_id = NULL, review_status = ?, review_note = ?, enabled = ? WHERE id = ?')
        .run(isReview ? 'needs_review' : null, isReview ? r.issues.join(' · ') : null, isReview ? 0 : 1, a.id);
      res.ids.push(a.id); if (isReview) res.review++; else res.created++;
    }
  });
  activity(db, 'account.import_v2', { details: { created: res.created, review: res.review, skipped: res.skipped } });
  return { ...res, summary: pv.summary };
}

// Admin sửa & xác nhận một Account "Cần kiểm tra" (vd. sửa email sai chính tả). Không tự sửa thay Admin.
export function confirmReview(db, id, { source_email, team_id, seller_id, enable = true } = {}) {
  const a = db.prepare('SELECT * FROM accounts WHERE id = ?').get(String(id)); if (!a) throw Object.assign(new Error('Không tìm thấy Account'), { status: 404 });
  const email = source_email !== undefined ? key(source_email) : key(a.source_email);
  if (!email || !EMAIL_RE.test(email)) throw Object.assign(new Error('Email iCloud chưa hợp lệ'), { status: 400 });
  if (suspiciousDomain(email)) throw Object.assign(new Error(`Tên miền "${email.split('@')[1]}" vẫn nghi sai chính tả — sửa lại trước khi xác nhận`), { status: 400 });
  const dupe = db.prepare('SELECT acc_name FROM accounts WHERE lower(source_email) = ? AND id <> ?').get(email, a.id);
  if (dupe) throw Object.assign(new Error(`Email đã thuộc account ${dupe.acc_name}`), { status: 400 });
  const tid = team_id !== undefined ? team_id : a.team_id; if (!tid) throw Object.assign(new Error('Chưa chọn Team'), { status: 400 });
  db.prepare('UPDATE accounts SET source_email = ?, team_id = ?, seller_id = ?, review_status = NULL, review_note = ?, enabled = ? WHERE id = ?')
    .run(email, tid, seller_id !== undefined ? seller_id : a.seller_id, `Admin xác nhận ${new Date().toISOString()}${a.source_email !== email ? ` (email cũ: ${a.source_email || 'trống'})` : ''}`, enable ? 1 : 0, a.id);
  activity(db, 'account.review_confirm', { account_id: a.id, details: { email_changed: a.source_email !== email } });
  return db.prepare('SELECT * FROM accounts WHERE id = ?').get(a.id);
}

export function errorsCsv(pv) {
  const esc = s => (/[",\n]/.test(String(s ?? '')) ? `"${String(s).replace(/"/g, '""')}"` : String(s ?? ''));
  return '﻿' + ['line,status,' + CSV_HEADERS.join(',') + ',gmail_actual,issues', ...pv.rows.filter(r => r.status !== 'new').map(r => [r.line, r.status, ...CSV_HEADERS.map(h => r[h]), r.gmail_actual, r.issues.join(' | ')].map(esc).join(','))].join('\n');
}
