// Dữ liệu DEMO cho giao diện 8 Team — hoàn toàn hư cấu, CHỈ dùng trong Demo Mode (không bao giờ chạy trên DB Live).
import crypto from 'node:crypto';
import { tx } from '../db.js';
import { createTeam, createSeller, createAccount, activity, notify } from './service.js';

const pick = a => a[crypto.randomInt(a.length)];
const r = n => crypto.randomInt(n);
const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const TEAMS = [['NVX', 'NovaX Demo', 'Leader A'], ['DUC', 'Đức Demo', 'Leader B'], ['FDX', 'FDx Demo', 'Leader C'], ['LTS', 'Lotus Demo', 'Leader D'], ['MPL', 'Maple Demo', 'Leader E'], ['ORC', 'Orca Demo', 'Leader F'], ['PIN', 'Pine Demo', 'Leader G'], ['SKY', 'Sky Demo', 'Leader H']];
const SELLERS = ['An', 'Bình', 'Chi', 'Dũng', 'Giang', 'Hà', 'Khánh', 'Linh', 'Minh', 'Nga', 'Oanh', 'Phúc', 'Quân', 'Sương', 'Tâm', 'Uyên', 'Vy', 'Xuân', 'Yến', 'Bảo', 'Cường', 'Duyên', 'Hải', 'Kiều'];
const TYPES = ['T-Shirt', 'Hoodie', 'Sweatshirt'], SIZES = ['S', 'M', 'L', 'XL', '2XL'], COLORS_P = ['Black', 'White', 'Sand'];

export function seedMultiTeam(db, mode) {
  if (mode !== 'demo') throw new Error('Chỉ tạo dữ liệu mẫu trong Demo Mode');
  if (db.prepare('SELECT 1 FROM teams LIMIT 1').get()) return { skipped: true };
  const now = new Date();
  const out = tx(db, () => {
    const teams = TEAMS.map(([code, name, leader], i) => createTeam(db, { code, name, leader, color: COLORS[i], sheet_team_value: name.replace(' Demo', ''), description: 'Team demo (hư cấu)',
      ...(i < 6 ? { sheet_spreadsheet_id: `DEMO-TEAM-${code}-${'0'.repeat(20)}`, sheet_gid: 1000 + i } : {}) }));
    // 6 Team có nơi ghi giả lập (5 đang chạy, 1 bị lỗi quyền); 2 Team chưa cấu hình
    teams.slice(0, 6).forEach((t, i) => db.prepare('UPDATE teams SET dest_active = 1, confirmed_at = ?, confirmed_dest = ?, auto_sync = ?, activation_at = ?, last_success = ?, paused = ?, drive_enabled = ?, sheet_check = ? WHERE id = ?')
      .run(now.toISOString(), `${t.sheet_spreadsheet_id}:${t.sheet_gid}`, i < 4 ? 1 : 0, new Date(now - 20 * 864e5).toISOString(), i === 5 ? null : new Date(now - r(3600e3)).toISOString(),
        i === 5 ? 'Tài khoản Google không có quyền ghi bảng tính này (403) — cấp quyền rồi bấm Tiếp tục' : null, i % 2 ? 0 : 1,
        JSON.stringify({ at: now.toISOString(), ok: true, canRead: true, canEditMeta: null, templateOk: true, gid: t.sheet_gid, steps: [{ name: 'Có quyền đọc bảng tính', ok: true, detail: 'Bảng giả lập' }, { name: 'Template SAN PM hợp lệ', ok: true, detail: '39 cột A:AM đúng mẫu' }] }), t.id));
    db.prepare("UPDATE teams SET drive_root_id = 'DEMOFOLDER' || id WHERE drive_enabled = 1").run();
    notify(db, `team-paused:${teams[5].id}`, { level: 'error', title: `Team ${teams[5].code}: tạm dừng đồng bộ`, message: 'Tài khoản Google không có quyền ghi bảng tính này (403)', team_id: teams[5].id, link: `/teams/${teams[5].id}` });
    const sellers = SELLERS.map((name, i) => createSeller(db, { name, team_id: teams[i % 8].id, notes: 'Seller demo' }));
    const accounts = [];
    for (let i = 0; i < 50; i++) {
      const unmapped = i >= 46; const s = sellers[i % 24];
      accounts.push(createAccount(db, { acc_name: `DM${String(i + 1).padStart(2, '0')}`, source_email: `dm${i + 1}.demo@icloud.example`, alias: `central+dm${String(i + 1).padStart(3, '0')}@example.com`, poshmark_username: `demo_closet_${i + 1}`, ...(unmapped ? {} : { seller_id: s.id }) }));
    }
    let n = 0; const stt0 = db.prepare('SELECT COALESCE(MAX(stt),0) n FROM orders').get().n;
    for (let d = 29; d >= 0; d--) {
      const day = new Date(now - d * 864e5); const iso = day.toISOString().slice(0, 10);
      const cnt = 5 + r(6);
      for (let k = 0; k < cnt; k++) {
        const a = db.prepare('SELECT * FROM accounts WHERE id = ?').get(pick(accounts.slice(0, 46)).id); const team = teams.find(t => t.id === a.team_id); const seller = sellers.find(s => s.id === a.seller_id);
        n++; const created = new Date(day.getTime() + r(8 * 3600e3)).toISOString(); const trk = '9400' + String(100000000000000000 + n * 7919 + r(9999)).slice(0, 18);
        const earning = Math.round((18 + r(2200) / 100) * 100) / 100;
        const id = Number(db.prepare(`INSERT INTO orders(uid, stt, date, team, seller, acc_name, buyer_id, earning, qty, status, label_url, tracking, account_id, marketplace_order_id, source, sale_date, created_at, updated_at,
          team_id, seller_id, team_name_snapshot, seller_name_snapshot) VALUES (?,?,?,?,?,?,?,?,1,'Chưa đi',?,?,?,?,'demo',?,?,?,?,?,?,?)`)
          .run('MTD' + n, stt0 + n, iso, team.name, seller?.name || '', a.acc_name, `demo_buyer_${n}`, earning, `https://drive.google.com/file/d/DEMOLABEL${String(n).padStart(20, '0')}/view`, trk, a.id, `demo${n}`, iso, created, created,
            team.id, seller?.id ?? null, team.name, seller?.name ?? null).lastInsertRowid);
        const items = r(6) === 0 ? 2 : 1;
        for (let p = 0; p < items; p++) {
          const iid = Number(db.prepare('INSERT INTO o27_items(order_id, pos, loai_ao, size, color, qty, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?)').run(id, p, pick(TYPES), pick(SIZES), pick(COLORS_P), created, created).lastInsertRowid);
          const ti = teams.indexOf(team); if (ti >= 6) continue; // Team chưa cấu hình nơi ghi → chưa đồng bộ
          const roll = r(100); const st = ti === 5 ? (roll < 70 ? 'synced' : 'pending') : d > 1 ? (roll < 90 ? 'synced' : roll < 95 ? 'error' : roll < 98 ? 'review' : 'duplicate') : (roll < 50 ? 'synced' : 'pending');
          db.prepare(`INSERT INTO o27_sync(local_order_id, local_order_item_id, destination_spreadsheet_id, destination_worksheet_gid, module_name, destination_row_number, synchronization_status, synchronization_timestamp, retry_count, next_attempt_at, last_error, template_version, created_at, updated_at)
            VALUES (?,?,?,?,'ORDER_2027',?,?,?,?,?,?,'demo',?,?)`).run(id, iid, team.sheet_spreadsheet_id, team.sheet_gid, st === 'synced' ? 100 + n : null, st, st === 'synced' ? created : null, st === 'error' ? 3 : 0,
            st === 'pending' ? new Date(Date.now() + 3600e3).toISOString() : null, st === 'error' ? 'Giá trị không qua kiểm tra dữ liệu của bảng: Size' : st === 'review' ? 'Trùng tracking với dòng đã có trên SAN PM' : st === 'duplicate' ? 'Trùng đơn đã có trên SAN PM' : ti === 5 && st === 'pending' ? 'Tài khoản Google không có quyền ghi bảng tính này (403)' : null,
            created, d > 0 ? created : new Date(Date.now() - 45 * 60000).toISOString());
        }
      }
    }
    activity(db, 'demo.seed_multi_team', { details: { teams: 8, sellers: 24, accounts: 50, orders: n } });
    return { teams: teams.length, sellers: sellers.length, accounts: accounts.length, orders: n };
  });
  return out;
}
