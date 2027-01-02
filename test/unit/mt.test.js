// Test Multi-Team trên DB tạm + bảng tính GIẢ LẬP (không bao giờ chạm Google Sheets/Drive thật)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.POD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'podmt-'));
const sqlite = await import('node:sqlite');
const { resetDemo } = await import('../../server/demo.js');
const { DemoDrive } = await import('../../server/drive.js');
const { processInbound } = await import('../../server/pipeline.js');
const { makeDemoLabelPdf } = await import('../../server/pdf.js');
const { FakeSheets } = await import('../../server/o27/sheets.js');
const { o27Ctx } = await import('../../server/o27/routes.js');
const M = await import('../../server/o27/model.js');
const E = await import('../../server/o27/engine.js');
const S = await import('../../server/mt/service.js');
const Y = await import('../../server/mt/sync.js');
const { overview } = await import('../../server/mt/stats.js');
const { evaluateAlerts } = await import('../../server/mt/routes.js');

const db = await resetDemo();
const fakes = {};
const base = () => ({ mode: 'demo', db, drive: new DemoDrive(db), sheetsOverride: t => (fakes[t.id] ||= FakeSheets.load(Y.fakeFile('demo', t), () => Y.fakeTeamSheet(t))) });
const rnd = () => Math.random().toString(36).slice(2, 8);
const sid = code => `TEST-SHEET-${code}-${'x'.repeat(24)}`;
let n = 0;
const trk = () => `9400${String(Date.now()).slice(-9)}${String(++n).padStart(9, '0')}`;
function addOrder(acc, { created = new Date().toISOString(), date = '2026-12-20', earning = 20 } = {}) {
  const a = S.getAccount(db, acc.id); const t = trk();
  const stt = db.prepare('SELECT COALESCE(MAX(stt),0)+1 n FROM orders').get().n;
  const id = Number(db.prepare(`INSERT INTO orders(uid, stt, date, team, seller, acc_name, buyer_id, earning, qty, status, label_url, tracking, account_id, source, sale_date, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,1,'Chưa đi',?,?,?,'demo',?,?,?)`).run('MT' + n, stt, date, a.team, a.seller, a.acc_name, 'buyer_' + n, earning, `https://drive.google.com/file/d/${'M'.repeat(28)}${n}/view`, t, a.id, date, created, created).lastInsertRowid);
  S.stampOrder(db, id, a);
  return { id, trk: t };
}
const sheetHas = (team, tracking) => { const sh = fakes[team.id].s.sheets[0]; return Object.entries(sh.cells).some(([k, c]) => k.endsWith(',5') && c.uev?.stringValue === tracking); };
async function drain(times = 4) { for (let i = 0; i < times; i++) await Y.teamWorkerTick(base()); }

let A, B, sA, sB, accA, accB;

test('30. Backup nhất quán (SQLite Backup API) + migration v6 thêm bảng, không đổi dữ liệu cũ', async () => {
  const before = db.prepare('SELECT COUNT(*) n FROM orders').get().n;
  const out = path.join(process.env.POD_DATA_DIR, 'bk.db');
  await sqlite.backup(db, out);
  const b = new sqlite.DatabaseSync(out, { readOnly: true });
  assert.equal(b.prepare('pragma integrity_check').get().integrity_check, 'ok');
  assert.equal(b.prepare('SELECT COUNT(*) n FROM orders').get().n, before);
  for (const t of ['teams', 'sellers', 'account_assignment_history', 'activity_logs', 'notifications']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t), t);
  assert.ok(db.prepare('pragma table_info(orders)').all().some(c => c.name === 'team_name_snapshot'));
  assert.equal(db.prepare('SELECT MAX(version) v FROM schema_migrations').get().v >= 6, true);
});

test('1–3. Tạo Team, Seller, Account (định danh nội bộ bất biến) + kiểm tra dữ liệu', () => {
  A = S.createTeam(db, { code: 'tma', name: 'Team A', sheet_team_value: 'Team A', color: '#2563eb' });
  B = S.createTeam(db, { code: 'TMB', name: 'Đức', sheet_team_value: 'Team Đức' });
  assert.equal(A.code, 'TMA'); assert.equal(A.dest_active, 0); assert.equal(A.auto_sync, 0);
  assert.throws(() => S.createTeam(db, { code: 'TMA', name: 'x' }), /đã tồn tại/);
  assert.throws(() => S.createTeam(db, { code: 'bad code!', name: 'x' }), /Team Code/);
  sA = S.createSeller(db, { name: 'Lan', team_id: A.id }); sB = S.createSeller(db, { name: 'Lan', team_id: B.id }); // trùng tên khác Team
  assert.notEqual(sA.id, sB.id); assert.notEqual(sA.code, sB.code);
  accA = S.createAccount(db, { acc_name: 'TA01', source_email: `ta01.${rnd()}@icloud.example`, alias: `central+ta01${rnd()}@example.com`, seller_id: sA.id });
  accB = S.createAccount(db, { acc_name: 'TB01', source_email: `tb01.${rnd()}@icloud.example`, alias: `central+tb01${rnd()}@example.com`, team_id: B.id, seller_id: sB.id });
  assert.match(accA.id, /^A[0-9a-f]{12}$/);
  assert.equal(accA.team_id, A.id, 'Seller → Team tự suy ra'); assert.equal(accA.team, 'Team A');
  assert.throws(() => S.createAccount(db, { acc_name: 'X', alias: accA.alias }), /alias/);
  assert.throws(() => S.assignAccount(db, accA.id, { team_id: B.id, seller_id: sA.id }), /Seller/);
});

test('4–6. Chuyển Account sang Team khác: có lịch sử, đơn cũ giữ đúng Team, đơn mới theo mapping mới', () => {
  const acc = S.createAccount(db, { acc_name: 'MV01', seller_id: sA.id });
  const old = addOrder(acc);
  S.assignAccount(db, acc.id, { team_id: B.id, seller_id: sB.id, note: 'chuyển' });
  const neu = addOrder(acc);
  const o1 = db.prepare('SELECT team_id, team_name_snapshot FROM orders WHERE id = ?').get(old.id), o2 = db.prepare('SELECT team_id FROM orders WHERE id = ?').get(neu.id);
  assert.equal(o1.team_id, A.id); assert.equal(o1.team_name_snapshot, 'Team A'); assert.equal(o2.team_id, B.id);
  const h = S.accountHistory(db, acc.id); assert.equal(h[0].from_team_id, A.id); assert.equal(h[0].to_team_id, B.id);
  assert.ok(db.prepare("SELECT 1 FROM activity_logs WHERE action = 'account.assign' AND account_id = ?").get(acc.id));
});

test('7–8. Thêm 8 Team rồi Team thứ 9 (không giới hạn cứng)', () => {
  for (let i = 1; i <= 7; i++) S.createTeam(db, { code: `T${i}`, name: `Team ${i}` });
  assert.ok(S.listTeams(db).length >= 9);
  const t9 = S.createTeam(db, { code: 'T9', name: 'Team 9' }); assert.ok(t9.id);
});

test('Chặn trùng nơi ghi giữa hai Team; Spreadsheet URL → ID + GID', () => {
  S.updateTeam(db, A.id, { sheet_url: `https://docs.google.com/spreadsheets/d/${sid('A')}/edit#gid=111` });
  assert.equal(S.getTeam(db, A.id).sheet_spreadsheet_id, sid('A')); assert.equal(S.getTeam(db, A.id).sheet_gid, 111);
  assert.throws(() => S.updateTeam(db, B.id, { sheet_spreadsheet_id: sid('A'), sheet_gid: 111 }), /nơi ghi của Team TMA/);
  S.updateTeam(db, B.id, { sheet_spreadsheet_id: sid('B'), sheet_gid: 222 });
});

test('Test Connection chỉ đọc + xác nhận nơi ghi', async () => {
  for (const t of [A, B]) {
    const r = await Y.testConnection(base(), t.id);
    assert.equal(r.ok, true, JSON.stringify(r.steps)); assert.equal(fakes[t.id].writes, 0, 'không ghi thử');
    assert.equal(r.writeVerified, false);
    Y.confirmDestination(db, t.id, 'demo');
  }
  assert.throws(() => Y.confirmDestination(db, S.createTeam(db, { code: 'NOCHK', name: 'x' }).id, 'demo'), /Test Connection/);
  A = S.getTeam(db, A.id); B = S.getTeam(db, B.id); assert.equal(A.dest_active, 1);
});

test('Test Connection: cột bị hoán đổi → ánh xạ theo tên (không chặn); trùng tiêu đề → lỗi template; Team không có trong dropdown', async () => {
  const bad = S.createTeam(db, { code: 'BAD', name: 'Bad', sheet_spreadsheet_id: sid('BAD'), sheet_gid: 9, sheet_team_value: 'Không có' });
  const fk = Y.fakeTeamSheet(S.getTeam(db, bad.id)); const c = fk.sheets[0].cells; const y = c['0,24'].uev, ag = c['0,36'].uev; c['0,24'].uev = ag; c['0,36'].uev = y; // Label ↔ Tracking
  for (const [k, cl] of Object.entries(c)) if (k.endsWith(',2') && cl.dv) cl.dv = { ...cl.dv, condition: { type: 'ONE_OF_LIST', values: [{ userEnteredValue: 'Team Khác' }] } };
  fakes[bad.id] = new FakeSheets(fk, null);
  const r = await Y.testConnection(base(), bad.id);
  assert.equal(r.ok, false); assert.equal(r.templateOk, true, 'Label ↔ Tracking đổi chỗ: nhận theo tên tiêu đề');
  assert.equal(r.columnMap.Tracking, 'Y'); assert.equal(r.columnMap['Label (*)'], 'AK');
  assert.ok(r.steps.some(s => /dropdown/.test(s.name) && !s.ok));
  c['0,25'].uev = { stringValue: 'Label' }; // hai cột cùng là Label → không xác định được cột đích
  const r2 = await Y.testConnection(base(), bad.id);
  assert.equal(r2.templateOk, false); assert.ok(r2.headerIssues.some(x => /Label/.test(x)));
  assert.throws(() => Y.confirmDestination(db, bad.id, 'demo'), /Test Connection/);
  assert.equal(Y.checkHeaders(['Month', 'Date dd/mm/yyyy', 'team(*)']).issues.some(x => x.startsWith('Cột C')), false, 'chuẩn hoá (*)/hoa thường');
});

test('10–12. Đơn Team A chỉ vào Sheet A, Team B chỉ vào Sheet B — không ghi chéo; nơi ghi cũ không nhận', async () => {
  const oa = addOrder(accA), ob = addOrder(accB);
  Y.queueTeamOrders(base(), A.id, [oa.id, ob.id]); // ob bị lọc (không thuộc Team A)
  Y.queueTeamOrders(base(), B.id, [ob.id]);
  await drain();
  assert.ok(sheetHas(A, oa.trk)); assert.ok(!sheetHas(A, ob.trk));
  assert.ok(sheetHas(B, ob.trk)); assert.ok(!sheetHas(B, oa.trk));
  // Team value đúng dropdown từng file
  const row = Object.entries(fakes[B.id].s.sheets[0].cells).find(([k, c]) => k.endsWith(',5') && c.uev?.stringValue === ob.trk)[0].split(',')[0];
  assert.equal(fakes[B.id].s.sheets[0].cells[`${row},2`].uev.stringValue, 'Team Đức');
  // Nơi ghi Order 2027 cũ chặn đơn của Team đã có nơi ghi riêng
  assert.match(E.routeBlock(db, M.o27Settings(db, 'demo'), oa.id), /nơi ghi riêng/);
  assert.match(E.routeBlock(db, M.o27Settings(db, 'demo', Y.teamDest(db, B)), oa.id), /không ghi sang Sheet của Team khác/);
});

test('20 + 26. Bấm Sync nhiều lần / chạy lại worker không tạo dòng trùng; module cũ & mới dùng chung bản ghi', async () => {
  const o = addOrder(accA);
  for (let i = 0; i < 3; i++) Y.queueTeamOrders(base(), A.id, [o.id]);
  await drain(); Y.queueTeamOrders(base(), A.id, [o.id]); await drain();
  const sh = fakes[A.id].s.sheets[0];
  assert.equal(Object.entries(sh.cells).filter(([k, c]) => k.endsWith(',5') && c.uev?.stringValue === o.trk).length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM o27_sync WHERE local_order_id = ?').get(o.id).n, 1);
});

test('22–23. Không ghi đè dữ liệu Seller, không đụng công thức O/P/R/S/X', async () => {
  const sh = fakes[A.id].s.sheets[0];
  const formulas = Object.fromEntries(Object.entries(sh.cells).filter(([, c]) => c.uev?.formulaValue && !/HYPERLINK/i.test(c.uev.formulaValue)).map(([k, c]) => [k, c.uev.formulaValue]));
  assert.ok(Object.keys(formulas).length >= 5);
  const seller = Object.entries(sh.cells).find(([k, c]) => k.startsWith('1,') && k.endsWith(',19') && c.uev)?.[1].uev.stringValue; // trạng thái do seller nhập ở dòng lịch sử
  const o = addOrder(accA); Y.queueTeamOrders(base(), A.id, [o.id]); await drain();
  for (const [k, f] of Object.entries(formulas)) assert.equal(sh.cells[k].uev.formulaValue, f, k);
  assert.equal(sh.cells['1,19'].uev.stringValue, seller);
});

test('16. Team A mất quyền (403) → chỉ tạm dừng Team A, giữ đơn trong hàng chờ; Team B vẫn đồng bộ', async () => {
  const oa = addOrder(accA), ob = addOrder(accB);
  Y.queueTeamOrders(base(), A.id, [oa.id]); Y.queueTeamOrders(base(), B.id, [ob.id]);
  fakes[A.id].fail = { on: 'any', status: 403, message: 'Google API 403: The caller does not have permission', sticky: true };
  await drain();
  const ta = S.getTeam(db, A.id);
  assert.match(ta.paused || '', /403/);
  assert.equal(db.prepare('SELECT synchronization_status s FROM o27_sync WHERE local_order_id = ?').get(oa.id).s, 'pending');
  assert.ok(sheetHas(B, ob.trk));
  const logs = fakes[A.id].log.length; await drain(); assert.equal(fakes[A.id].log.length, logs, 'không retry liên tục khi Team bị tạm dừng');
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE key = ? AND resolved_at IS NULL").get(`team-paused:${A.id}`));
  // Cấp quyền lại → tiếp tục → đơn được ghi, không mất đơn
  fakes[A.id].fail = null; db.prepare('UPDATE teams SET paused = NULL WHERE id = ?').run(A.id);
  await drain(); assert.ok(sheetHas(A, oa.trk), JSON.stringify(db.prepare('SELECT synchronization_status, last_error, next_attempt_at, retry_count FROM o27_sync WHERE local_order_id = ?').all(oa.id)) + JSON.stringify(S.getTeam(db, A.id).paused));
});

test('17–19. Giới hạn tốc độ 429 → giữ hàng chờ (DB), không mất đơn; khởi động lại vẫn xử lý tiếp', async () => {
  const o = addOrder(accB); Y.queueTeamOrders(base(), B.id, [o.id]);
  fakes[B.id].fail = { on: 'read', status: 429, message: 'Google API 429: Quota exceeded' };
  await Y.teamWorkerTick(base());
  const r = db.prepare('SELECT synchronization_status s, next_attempt_at t FROM o27_sync WHERE local_order_id = ?').get(o.id);
  assert.equal(r.s, 'pending'); assert.ok(E.syncCooldown.until > Date.now());
  // "Khởi động lại": bỏ cache bảng giả lập + hết cooldown → hàng chờ trong DB vẫn còn và được xử lý
  E.syncCooldown.until = 0; db.prepare('UPDATE o27_sync SET next_attempt_at = ? WHERE local_order_id = ?').run(new Date(0).toISOString(), o.id);
  delete fakes[B.id]; await drain();
  assert.ok(sheetHas(B, o.trk));
});

test('21. Auto Sync không đẩy đơn lịch sử; activation_at không reset khi tắt/bật lại', async () => {
  const hist = addOrder(accA, { created: '2020-01-01T00:00:00.000Z' });
  Y.setAutoSync(db, A.id, true); const act = S.getTeam(db, A.id).activation_at;
  const fresh = addOrder(accA, { created: new Date(Date.now() + 1000).toISOString() });
  await drain();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM o27_sync WHERE local_order_id = ?').get(hist.id).n, 0);
  assert.ok(sheetHas(A, fresh.trk));
  Y.setAutoSync(db, A.id, false); Y.setAutoSync(db, A.id, true);
  assert.equal(S.getTeam(db, A.id).activation_at, act);
});

test('9, 13–15. Email Gmail tổng: Account Team A → đơn gắn Team A, Label vào thư mục Drive của Team; không rõ Account → Needs Review', async () => {
  const drive = new DemoDrive(db);
  const root = await drive.ensurePath(['POD MANAGEMENT', 'TMA - Team A']);
  S.updateTeam(db, A.id, { drive_enabled: true, drive_root_id: root });
  const pdf = await makeDemoLabelPdf({ tracking: trk(), orderId: 'ord' + rnd(), buyerId: 'buyer_x', shipTo: ['A', 'B'] });
  const r = await processInbound(base(), { source: 'demo', gmailMessageId: 'mt-' + rnd(), attachmentId: 'a', receivedAt: new Date(), headers: { to: accA.alias }, filename: 'l.pdf', pdf });
  assert.equal(r.status, 'processed', r.message);
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(r.orderId);
  assert.equal(o.team_id, A.id); assert.equal(o.seller_id, sA.id); assert.equal(o.team_name_snapshot, 'Team A');
  const lv = db.prepare('SELECT drive_file_id FROM label_versions WHERE order_id = ?').get(o.id);
  const rel = db.prepare('SELECT rel_path FROM drive_files WHERE id = ?').get(lv.drive_file_id).rel_path;
  assert.match(rel, /^POD MANAGEMENT\/TMA - Team A\/LABELS\/\d{4}\/\d{2}\/\d{4}-\d{2}-\d{2}\/TA01\//);
  // Thư mục Mockup đi theo Team của đơn
  const { folderFor } = await import('../../server/mt/drive.js');
  const mf = await folderFor(base(), { kind: 'mockup', isoDate: '2026-12-26', team: S.getTeam(db, A.id), accName: 'TA01' });
  assert.deepEqual(drive.relOf(mf), ['POD MANAGEMENT', 'TMA - Team A', 'MOCKUPS', '2026', '12', '2026-12-26', 'TA01']);
  const pdf2 = await makeDemoLabelPdf({ tracking: trk(), orderId: 'ord' + rnd(), buyerId: 'buyer_y', shipTo: ['A', 'B'] });
  const u = await processInbound(base(), { source: 'demo', gmailMessageId: 'mt-' + rnd(), attachmentId: 'a', receivedAt: new Date(), headers: { to: 'central+unknown999@example.com', 'x-forwarded-for': 'nobody@icloud.example' }, filename: 'l.pdf', pdf: pdf2 });
  assert.equal(u.status, 'needs_review');
});

test('Account chưa có Team → đơn vẫn lưu nhưng KHÔNG ghi vào bất kỳ Sheet nào (không fallback)', () => {
  const lone = S.createAccount(db, { acc_name: 'LONE' });
  const o = addOrder(lone);
  assert.equal(db.prepare('SELECT team_id FROM orders WHERE id = ?').get(o.id).team_id, null);
  assert.match(E.routeBlock(db, M.o27Settings(db, 'demo'), o.id), /chưa được phân Team/);
  evaluateAlerts({ db, mode: 'demo' });
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE key = 'account-no-team' AND resolved_at IS NULL").get());
  evaluateAlerts({ db, mode: 'demo' });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notifications WHERE key = 'account-no-team'").get().n, 1, 'không tạo thông báo trùng');
});

test('27–28. Dashboard lọc đúng Team, không cộng trùng Earning khi đơn có nhiều item', () => {
  const day = '2026-11-15';
  const o1 = addOrder(accB, { date: day, earning: 30 }), o2 = addOrder(accB, { date: day, earning: 12.5 });
  addOrder(accA, { date: day, earning: 99 });
  const t = new Date().toISOString();
  for (let p = 0; p < 3; p++) db.prepare('INSERT INTO o27_items(order_id, pos, created_at, updated_at) VALUES (?,?,?,?)').run(o1.id, p, t, t); // 3 sản phẩm
  const ov = overview(db, { team: String(B.id), preset: 'custom', from: day, to: day });
  assert.equal(ov.kpis.orders, 2); assert.equal(ov.kpis.earning, 42.5);
  const all = overview(db, { team: 'all', preset: 'custom', from: day, to: day });
  assert.equal(all.kpis.orders, 3); assert.equal(all.kpis.earning, 141.5);
  assert.equal(ov.byTeam.length, 1); void o2;
});

test('29. Import CSV hàng loạt: preview kiểm tra trùng/Team/Seller, không ghi đè Account cũ', () => {
  const rows = ['account_name,icloud_email,gmail_alias,seller_code,team_code'];
  for (let i = 0; i < 50; i++) rows.push(`IM${i},im${i}.${rnd()}@icloud.example,central+im${i}x${rnd()}@example.com,${sA.code},TMA`);
  rows.push(`TA01,dup@icloud.example,,,TMA`); // Account đã có
  rows.push(`ZZ1,zz@icloud.example,,${sB.code},TMA`); // Seller không thuộc Team
  rows.push(`ZZ2,zz2@icloud.example,,,NOPE`); // Team không tồn tại
  const csv = rows.join('\n');
  const pv = S.importPreview(db, csv);
  assert.equal(pv.filter(r => r.ok).length, 50);
  assert.match(pv.find(r => r.account_name === 'TA01').errors.join(), /đã tồn tại/);
  assert.match(pv.find(r => r.account_name === 'ZZ1').errors.join(), /không thuộc Team/);
  assert.match(pv.find(r => r.account_name === 'ZZ2').errors.join(), /không tồn tại/);
  const before = S.getAccount(db, accA.id);
  const r = S.importApply(db, csv); assert.equal(r.created, 50);
  assert.deepEqual(S.getAccount(db, accA.id), before);
  assert.throws(() => S.importPreview(db, 'a,b\n1,2'), /Thiếu cột/);
});

test('Migration dữ liệu cũ: chỉ đề xuất từ dữ liệu đã xác minh, không đổi trạng thái đồng bộ', () => {
  const pv = S.migrationPreview(db);
  assert.ok(pv.teams.some(t => t.name === 'FDx'));
  const syncedBefore = db.prepare("SELECT COUNT(*) n FROM o27_sync WHERE synchronization_status = 'synced'").get().n;
  const r = S.migrationApply(db, { teams: ['FDx'] });
  assert.ok(r.accounts >= 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM o27_sync WHERE synchronization_status = 'synced'").get().n, syncedBefore);
  const fdx = db.prepare("SELECT * FROM teams WHERE name = 'FDx'").get();
  assert.equal(fdx.dest_active, 0); assert.equal(fdx.auto_sync, 0, 'không tự kích hoạt nơi ghi');
  assert.ok(db.prepare('SELECT COUNT(*) n FROM orders WHERE team_id = ?').get(fdx.id).n > 0);
  assert.equal(S.migrationApply(db, { teams: ['FDx'] }).teams, 0, 'chạy lại không tạo trùng');
});

test('Archive Team còn Account hoạt động → chặn; không xoá vĩnh viễn', () => {
  assert.throws(() => S.archiveTeam(db, A.id), /còn \d+ Account/);
  const t = S.createTeam(db, { code: 'ARC', name: 'Arc' }); assert.equal(S.archiveTeam(db, t.id).status, 'archived');
  assert.ok(S.getTeam(db, t.id));
});

test('Activity log không chứa token/secret', () => {
  S.activity(db, 'test.secret', { details: { access_token: 'abc', refresh_token: 'x', note: 'ok' } });
  const d = db.prepare("SELECT details FROM activity_logs WHERE action = 'test.secret'").get().details;
  assert.ok(!/abc|refresh/.test(d)); assert.match(d, /ok/);
});

test('25. Order 2027 (nơi ghi cũ) vẫn lập kế hoạch được cho đơn của Team chưa có nơi ghi riêng', async () => {
  const fdx = db.prepare("SELECT * FROM teams WHERE name = 'FDx'").get();
  const acc = db.prepare('SELECT * FROM accounts WHERE team_id = ? LIMIT 1').get(fdx.id);
  const o = addOrder(acc);
  assert.equal(E.routeBlock(db, M.o27Settings(db, 'demo'), o.id), null);
  const c = o27Ctx({ mode: 'demo', db, drive: new DemoDrive(db) });
  const p = await E.plan(c, [o.id]);
  assert.ok(!p.plans[0].blocking.some(b => /Team/.test(b)), p.plans[0].blocking.join());
});

test('Dashboard: 1 tracking khác nhau = 1 đơn (đơn nhiều item vẫn 1 đơn), đếm theo NGÀY BÁN', async () => {
  const { overview } = await import('../../server/mt/stats.js');
  const d = await resetDemo();
  d.prepare('DELETE FROM orders').run();
  let n = 0; const add = (tracking, sale, date, earning) => { n++; return Number(d.prepare(`INSERT INTO orders(uid, stt, date, sale_date, acc_name, buyer_id, earning, qty, status, tracking, source, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,'Chưa đi',?,'gmail',?,?)`).run('U' + n, n, date, sale, 'A1', 'b' + n, earning, tracking, new Date().toISOString(), new Date().toISOString()).lastInsertRowid); };
  const a = add('9400000000000000000001', '2030-01-10', '2030-01-10', 20);
  add('9400000000000000000001', '2030-01-10', '2030-01-10', 20); // dòng trùng tracking → không đếm 2 lần
  add('9400000000000000000002', '2030-01-09', '2030-01-10', 15); // bán ngày 9, nhận email ngày 10 → thuộc ngày 9
  add('9400000000000000000003', null, '2030-01-10', 30); // thiếu ngày bán → dùng ngày nhận
  for (let i = 0; i < 3; i++) d.prepare("INSERT INTO o27_items(order_id, pos, created_at, updated_at) VALUES (?,?,?,?)").run(a, i + 1, "x", "x");
  const o = overview(d, { preset: 'custom', from: '2030-01-10', to: '2030-01-10' });
  assert.equal(o.kpis.orders, 2, 'tracking …01 (1 đơn) + …03'); assert.equal(o.kpis.items, 4, '3 item + 1'); assert.equal(o.kpis.earning, 50, 'không cộng trùng earning');
  assert.equal(overview(d, { preset: 'custom', from: '2030-01-09', to: '2030-01-09' }).kpis.orders, 1);
});

test('Xoá Account: cần gõ đúng tên; chưa có đơn → xoá hẳn; có đơn → chỉ archive, giữ đơn', async () => {
  const db = await resetDemo();
  const rid = Math.random().toString(36).slice(2, 7);
  const x = S.createAccount(db, { acc_name: 'DEL' + rid, source_email: `del${rid}@icloud.example`, alias: `central+del${rid}@example.com` });
  assert.throws(() => S.deleteAccount(db, x.id, { confirm: 'sai' }), /Gõ đúng tên/);
  assert.deepEqual(S.deleteAccount(db, x.id, { confirm: x.acc_name }), { mode: 'deleted' });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM accounts WHERE id = ?').get(x.id).n, 0);
  const y = S.createAccount(db, { acc_name: 'KEEP' + rid, source_email: `keep${rid}@icloud.example`, alias: `central+keep${rid}@example.com` });
  const o = db.prepare('SELECT id FROM orders LIMIT 1').get();
  const prev = db.prepare('SELECT account_id FROM orders WHERE id = ?').get(o.id).account_id;
  db.prepare('UPDATE orders SET account_id = ? WHERE id = ?').run(y.id, o.id);
  const r = S.deleteAccount(db, y.id, { confirm: y.acc_name });
  assert.equal(r.mode, 'archived'); assert.equal(r.orders, 1);
  const a = db.prepare('SELECT archived_at, enabled FROM accounts WHERE id = ?').get(y.id); assert.ok(a.archived_at); assert.equal(a.enabled, 0);
  assert.equal(db.prepare('SELECT account_id FROM orders WHERE id = ?').get(o.id).account_id, y.id); // đơn giữ nguyên
  db.prepare('UPDATE orders SET account_id = ? WHERE id = ?').run(prev, o.id);
});
