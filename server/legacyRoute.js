// Nơi ghi hiện có (Order 2027 → SAN PM cũ, Order → Poshmark US T12) chỉ dành cho các Team được chỉ định.
// Team khác (chưa có nơi ghi riêng) vẫn nhận đơn/label bình thường nhưng KHÔNG ghi chéo vào Sheet của Team này.
// Setting 'legacy_dest_teams' = ['NOVAX', ...] (Team Code). Không đặt / rỗng = không giới hạn (hành vi cũ).
import { getSetting } from './db.js';

export function legacyTeams(db) {
  const codes = getSetting(db, 'legacy_dest_teams', null);
  if (!Array.isArray(codes) || !codes.length) return null;
  try { return db.prepare(`SELECT id, code, name FROM teams WHERE code IN (${codes.map(() => '?').join(',')})`).all(...codes); } catch { return null; }
}
export function legacyClause(db, alias = 'o') {
  const ts = legacyTeams(db); if (!ts) return { sql: '', args: [] };
  if (!ts.length) return { sql: ' AND 0', args: [] };
  return { sql: ` AND ${alias}.team_id IN (${ts.map(() => '?').join(',')})`, args: ts.map(t => t.id) };
}
// null = được phép; chuỗi = lý do chặn
export function legacyBlock(db, orderId) {
  const ts = legacyTeams(db); if (!ts) return null;
  const o = db.prepare('SELECT o.team_id, t.name FROM orders o LEFT JOIN teams t ON t.id = o.team_id WHERE o.id = ?').get(orderId) || {};
  if (ts.some(t => t.id === o.team_id)) return null;
  const owners = ts.map(t => t.name).join(', ') || '(chưa chọn Team)';
  return o.team_id ? `Đơn thuộc Team "${o.name}" — nơi ghi này chỉ dành cho Team ${owners}; Team "${o.name}" chưa có Sheet riêng` : `Đơn chưa được phân Team — nơi ghi này chỉ dành cho Team ${owners}`;
}
