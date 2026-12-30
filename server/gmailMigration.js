// "Chuyển Gmail nhận đơn" (dùng trong tương lai): đổi Gmail connection nhận đơn cho Account / nhóm Account / cả Team.
// - Có xem trước, danh sách iCloud Rule cần đổi (Admin tự đổi trong iCloud — hệ thống KHÔNG tự đổi), thời điểm hiệu lực, rollback.
// - KHÔNG bao giờ đổi đơn cũ (đơn giữ snapshot Gmail/Drive/Sheets lúc nhận).
// - Account NovaX: chặn, trừ khi Admin gõ xác nhận rõ ràng.
import { tx } from './db.js';
import { getConnection, effectiveGmail, legacyConnection } from './connections.js';
import { activity } from './mt/service.js';

const now = () => new Date().toISOString();
const err = (m, status = 400) => Object.assign(new Error(m), { status });
export const NOVAX_CONFIRM = 'CHUYEN NOVAX';

function targets(db, { scope, account_ids = [], team_id }) {
  if (scope === 'team') { if (!team_id) throw err('Chưa chọn Team'); return db.prepare('SELECT a.*, t.code team_code, t.name team_name FROM accounts a LEFT JOIN teams t ON t.id = a.team_id WHERE a.team_id = ? AND a.archived_at IS NULL').all(Number(team_id)); }
  const ids = (account_ids || []).map(String).filter(Boolean); if (!ids.length) throw err('Chưa chọn Account');
  return db.prepare(`SELECT a.*, t.code team_code, t.name team_name FROM accounts a LEFT JOIN teams t ON t.id = a.team_id WHERE a.id IN (${ids.map(() => '?').join(',')})`).all(...ids);
}

export function previewMigration(db, body) {
  const to = getConnection(db, body.to_connection); if (!to) throw err('Chưa chọn Gmail mới');
  const list = targets(db, body);
  const toEmail = to.verified_email || to.expected_email;
  const rows = list.map(a => {
    const from = effectiveGmail(db, a); const fc = getConnection(db, from);
    return { id: a.id, acc_name: a.acc_name, team: a.team_name, team_code: a.team_code, source_email: a.source_email, from_connection: from, from_email: fc?.verified_email || fc?.expected_email || null,
      to_connection: to.id, to_email: toEmail, unchanged: from === to.id, novax: a.team_code === 'NOVAX',
      icloud_rule: a.source_email ? `iCloud (${a.source_email}): chuyển tiếp email Poshmark → ${toEmail}` : 'Account chưa có email iCloud — bổ sung trước' };
  });
  const checks = [
    { name: 'Gmail mới đã kết nối & xác minh OAuth', ok: to.oauth_status === 'connected' || !!to.is_legacy },
    { name: 'Gmail mới đang bật theo dõi (hoặc sẽ bật trước thời điểm hiệu lực)', ok: !!to.monitoring, warn: !to.monitoring },
    { name: 'Mọi Account có email iCloud', ok: rows.every(r => r.source_email) },
    { name: 'Không có Account NovaX (hoặc đã xác nhận rõ ràng)', ok: !rows.some(r => r.novax) || body.confirm_novax === NOVAX_CONFIRM },
  ];
  if (body.scope === 'team' && body.move_drive) checks.push({ name: 'Drive mới: thư mục Team phải được tạo/kiểm tra trước khi upload (đơn mới)', ok: true, warn: true });
  return { rows, checks, changing: rows.filter(r => !r.unchanged).length, novax: rows.filter(r => r.novax).length,
    effective_at: body.effective_at ? new Date(body.effective_at).toISOString() : now(), note: 'Đơn cũ giữ nguyên Gmail/Drive/Sheets đã snapshot. iCloud Rule do Admin đổi thủ công.' };
}

export function applyMigration(db, body) {
  const pv = previewMigration(db, body);
  const blocking = pv.checks.filter(c => !c.ok && !c.warn); if (blocking.length) throw err('Chưa đạt: ' + blocking.map(c => c.name).join('; '));
  const eff = pv.effective_at; const scheduled = Date.parse(eff) > Date.now() + 5000;
  const snapshot = { accounts: pv.rows.map(r => ({ id: r.id, gmail_connection_id: db.prepare('SELECT gmail_connection_id g FROM accounts WHERE id = ?').get(r.id)?.g ?? null })),
    team: body.scope === 'team' ? db.prepare('SELECT id, gmail_connection_id, drive_connection_id FROM teams WHERE id = ?').get(Number(body.team_id)) : null };
  const id = Number(db.prepare(`INSERT INTO gmail_migrations(scope, team_id, account_ids, from_connection, to_connection, move_drive, effective_at, status, snapshot, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(body.scope || 'accounts', body.team_id || null, JSON.stringify(pv.rows.map(r => r.id)), [...new Set(pv.rows.map(r => r.from_connection))].join(','), body.to_connection, body.move_drive ? 1 : 0, eff, scheduled ? 'scheduled' : 'pending', JSON.stringify(snapshot), String(body.note || '').slice(0, 500), now()).lastInsertRowid);
  if (!scheduled) runMigration(db, id);
  return db.prepare('SELECT * FROM gmail_migrations WHERE id = ?').get(id);
}

function runMigration(db, id) {
  const m = db.prepare('SELECT * FROM gmail_migrations WHERE id = ?').get(id); if (!m || !['pending', 'scheduled'].includes(m.status)) return;
  tx(db, () => {
    if (m.scope === 'team' && m.team_id) {
      db.prepare('UPDATE teams SET gmail_connection_id = ?, updated_at = ? WHERE id = ?').run(m.to_connection, now(), m.team_id);
      if (m.move_drive) db.prepare('UPDATE teams SET drive_connection_id = ?, updated_at = ? WHERE id = ?').run(m.to_connection, now(), m.team_id);
      db.prepare('INSERT INTO team_connection_history(team_id, field, from_value, to_value, note, created_at) VALUES (?,?,?,?,?,?)').run(m.team_id, 'gmail_connection_id', m.from_connection, m.to_connection, `Chuyển Gmail #${m.id}`, now());
    } else for (const aid of JSON.parse(m.account_ids)) db.prepare('UPDATE accounts SET gmail_connection_id = ? WHERE id = ?').run(m.to_connection, aid);
    db.prepare("UPDATE gmail_migrations SET status = 'applied' WHERE id = ?").run(id);
  });
  activity(db, 'gmail_migration.apply', { team_id: m.team_id, details: { id, to: m.to_connection, accounts: JSON.parse(m.account_ids).length } });
}
export function applyDueMigrations(db) {
  try { for (const m of db.prepare("SELECT id FROM gmail_migrations WHERE status = 'scheduled' AND effective_at <= ?").all(now())) runMigration(db, m.id); } catch { /* chưa migration v7 */ }
}

export function rollbackMigration(db, id) {
  const m = db.prepare('SELECT * FROM gmail_migrations WHERE id = ?').get(Number(id)); if (!m) throw err('Không tìm thấy', 404);
  if (!['applied', 'scheduled', 'pending'].includes(m.status)) throw err('Lần chuyển này đã được rollback');
  const snap = JSON.parse(m.snapshot || '{}');
  tx(db, () => {
    for (const a of snap.accounts || []) db.prepare('UPDATE accounts SET gmail_connection_id = ? WHERE id = ?').run(a.gmail_connection_id, a.id);
    if (snap.team) {
      db.prepare('UPDATE teams SET gmail_connection_id = ?, drive_connection_id = ?, updated_at = ? WHERE id = ?').run(snap.team.gmail_connection_id, snap.team.drive_connection_id, now(), snap.team.id);
      db.prepare('INSERT INTO team_connection_history(team_id, field, from_value, to_value, note, created_at) VALUES (?,?,?,?,?,?)').run(snap.team.id, 'gmail_connection_id', m.to_connection, snap.team.gmail_connection_id, `Rollback chuyển Gmail #${m.id}`, now());
    }
    db.prepare("UPDATE gmail_migrations SET status = 'rolled_back', rolled_back_at = ? WHERE id = ?").run(now(), m.id);
  });
  activity(db, 'gmail_migration.rollback', { team_id: m.team_id, details: { id: m.id } });
  return db.prepare('SELECT * FROM gmail_migrations WHERE id = ?').get(m.id);
}
export const listMigrations = db => db.prepare('SELECT * FROM gmail_migrations ORDER BY id DESC LIMIT 100').all();
export { legacyConnection };
