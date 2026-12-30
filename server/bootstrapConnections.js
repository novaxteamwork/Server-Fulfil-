// Khởi tạo POD Central (chạy MỘT lần, an toàn chạy lại): node server/bootstrapConnections.js [--apply]
// - Mặc định CHỈ XEM TRƯỚC. --apply: sao lưu DB bằng SQLite Backup API rồi mới ghi.
// - Không đụng token/cursor/thời điểm kích hoạt của Gmail NovaX, không đổi nơi ghi cũ, không bật Team, không bật theo dõi Gmail mới.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { backup } from 'node:sqlite';
import { openDb } from './db.js';
import { modeDir } from './config.js';
import { ensureConnections, getConnection, legacyConnection } from './connections.js';
import { updateTeam } from './mt/service.js';

export const NOVAX_EMAIL = 'novaxteam.order@gmail.com';
export const CENTRAL = { id: 'podcentral', display_name: 'POD Central', expected_email: 'dongnamecom@gmail.com' };
// Team code → nơi ghi SAN PM (gid 0, worksheet "SAN PM"), giá trị dropdown cột C, thư mục Drive
export const TEAM_DEST = {
  DC: { sheet: '1JHyTsUJAyNP5U2IOa2Ypku1Heoa_sV1rN-_skk2dDZQ', value: 'Team Đức', folder: 'Team Đức', note: 'Team DC ghi vào file "1. DP-PM TEAM ĐỨC", giá trị cột C "Team Đức" — Admin xác nhận mapping này' },
  THAO: { sheet: '1t-LTZAwS-zc_8ZovTk1SOq8CJHnp77rUpdhJDeJ1BMI', value: 'Team Thảo', folder: 'Team Thảo' },
  TRAM: { sheet: '19hjhWjPI5LVEF4bPCtZnGy8UBSgke_WivXi-LY5lCUE', value: 'Team Trâm', folder: 'Team Trâm' },
  TRAN: { sheet: '1dZiN0qubKeRfCNBT3BlaFVm07dgsTaQVzmn6RTxk7gM', value: 'Team Trân', folder: 'Team Trân' },
  DIEU: { sheet: '1yQh9PKH6iWT22rKwT-lMP1yeWkPqQWWEIzsOiGi9O8M', value: 'Team Diệu', folder: 'Team Diệu' },
  QUOC: { sheet: '1ZnwHOaARo7rPlm-qgqydUqQuG_WkETDnKh1YGtxcB6Y', value: 'Quốc', folder: 'Team Quốc' },
  QUYEN: { sheet: '1XnLjWGXpnlzWlRp1xNLjXBqsL6ZAmmMU39yYTLtSUBg', value: 'Team Quyền', folder: 'Team Quyền' },
  SON: { sheet: '1yjwKJVgi_nAP82AX_DbSAPEx_0zhNKpR2jVOQr0yorg', value: 'Team Sơn', folder: 'Team Sơn' },
  TRONG: { sheet: '1DTP_RF8yka9Va6LklJGi7LndBRqmXgClHpzPa389Enc', value: 'Team Trọng', folder: 'Team Trọng' },
  THANH: { sheet: '15a4hzaWZUzGY2_a0mf9-iL0TALOnG2RNHnJ72Mwvftc', value: 'Team Thành', folder: 'Team Thành' },
};
// Dữ liệu CSV gốc cần Admin xem lại (không tự sửa)
const REVIEW = { US05: { email: 'richard82marcum@ciloud.com', note: 'Email trong CSV dùng tên miền "ciloud.com" (nghi sai chính tả icloud.com) — Admin sửa và xác nhận' },
  TD32: { email: null, note: 'Email trong CSV sai định dạng: "SAMANTHA JACALYN JANSEN@icloud.com" — Admin nhập email đúng và xác nhận' } };

export function plan(db) {
  const out = [];
  const teams = db.prepare('SELECT * FROM teams').all();
  const novax = teams.find(t => t.code === 'NOVAX');
  if (novax && novax.gmail_connection_id !== 'legacy') out.push({ team: 'NOVAX', set: { gmail_connection_id: 'legacy', drive_connection_id: 'legacy', sheets_connection_id: 'legacy' } });
  for (const [code, d] of Object.entries(TEAM_DEST)) {
    const t = teams.find(x => x.code === code); if (!t) { out.push({ team: code, missing: true }); continue; }
    const set = {};
    for (const k of ['gmail_connection_id', 'drive_connection_id', 'sheets_connection_id']) if (t[k] !== CENTRAL.id) set[k] = CENTRAL.id;
    if (t.sheet_spreadsheet_id !== d.sheet) set.sheet_spreadsheet_id = d.sheet;
    if (t.sheet_gid !== 0) set.sheet_gid = 0;
    if (t.sheet_name !== 'SAN PM') set.sheet_name = 'SAN PM';
    if (t.sheet_team_value !== d.value) set.sheet_team_value = d.value;
    if (t.drive_folder_name !== d.folder) set.drive_folder_name = d.folder;
    if (d.note && t.mapping_note !== d.note) set.mapping_note = d.note;
    if (Object.keys(set).length) out.push({ team: code, id: t.id, set });
  }
  const review = [];
  for (const [name, r] of Object.entries(REVIEW)) {
    const a = db.prepare('SELECT * FROM accounts WHERE acc_name = ?').get(name);
    if (a && a.review_status !== 'needs_review') review.push({ id: a.id, acc_name: name, from_email: a.source_email, to_email: r.email ?? a.source_email, note: r.note });
  }
  return { teams: out, review };
}

export async function run({ apply = false, mode = 'live' } = {}) {
  const db = openDb(mode); // migration bổ sung (v7) chạy tại đây — chỉ THÊM bảng/cột
  ensureConnections(db);
  const leg = legacyConnection(db);
  if (leg && (!leg.expected_email || leg.display_name !== 'NovaX')) {
    if (apply) db.prepare('UPDATE google_connections SET display_name = ?, expected_email = COALESCE(NULLIF(expected_email, \'\'), ?), updated_at = ? WHERE id = ?').run('NovaX', NOVAX_EMAIL, new Date().toISOString(), leg.id);
  }
  const p = plan(db);
  const needCentral = !getConnection(db, CENTRAL.id);
  if (!apply) return { preview: true, needCentral, ...p };
  const dir = path.join(path.dirname(modeDir(mode)), 'backups'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${mode}-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}-truoc-pod-central.db`);
  await backup(db, file);
  const t = new Date().toISOString();
  if (needCentral) db.prepare(`INSERT INTO google_connections(id, display_name, expected_email, token_key, oauth_status, monitoring, is_legacy, sort, created_at, updated_at) VALUES (?, ?, ?, ?, 'not_connected', 0, 0, 1, ?, ?)`)
    .run(CENTRAL.id, CENTRAL.display_name, CENTRAL.expected_email, `gc_tokens:${CENTRAL.id}`, t, t);
  for (const x of p.teams) if (x.set && x.id) updateTeam(db, x.id, { ...x.set, connection_note: 'Khởi tạo POD Central' });
  if (p.teams.find(x => x.team === 'NOVAX')) { const id = db.prepare("SELECT id FROM teams WHERE code = 'NOVAX'").get().id; updateTeam(db, id, { ...p.teams.find(x => x.team === 'NOVAX').set, connection_note: 'Gmail NovaX hiện tại (giữ nguyên)' }); }
  for (const r of p.review) db.prepare('UPDATE accounts SET source_email = ?, review_status = ?, review_note = ?, enabled = 0 WHERE id = ?').run(r.to_email, 'needs_review', r.note, r.id);
  return { applied: true, backup: file, needCentral, ...p };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run({ apply: process.argv.includes('--apply'), mode: process.argv.includes('--demo') ? 'demo' : 'live' })
    .then(r => { console.log(JSON.stringify(r, null, 2)); process.exit(0); })
    .catch(e => { console.error(e); process.exit(1); });
}
