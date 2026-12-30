// Multi Google Connection + Import CSV v2 — DB tạm, fetch GIẢ LẬP (không gọi Google thật, không ghi Sheets/Drive thật)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.POD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'podconn-'));
const { resetDemo } = await import('../../server/demo.js');
const { DemoDrive } = await import('../../server/drive.js');
const { getSetting, setSetting } = await import('../../server/db.js');
const G = await import('../../server/google.js');
const C = await import('../../server/connections.js');
const S = await import('../../server/mt/service.js');
const Y = await import('../../server/mt/sync.js');
const I = await import('../../server/importAccounts.js');
const { processInbound } = await import('../../server/pipeline.js');
const { makeDemoLabelPdf } = await import('../../server/pdf.js');
const { LiveSheets } = await import('../../server/o27/sheets.js');
const B = await import('../../server/bootstrapConnections.js');

const db = await resetDemo();
const ctx = () => ({ mode: 'demo', db, drive: new DemoDrive(db) });
const rnd = () => Math.random().toString(36).slice(2, 8);
let n = 0; const trk = () => `9400${String(Date.now()).slice(-9)}${String(++n).padStart(9, '0')}`;
const LEGACY_TOK = { access_token: 'legacy-access', refresh_token: 'legacy-refresh', expires_at: Date.now() + 3600e3, scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/spreadsheets' };
setSetting(db, 'google_oauth', { client_id: 'cid.apps.googleusercontent.com', client_secret: 'sec' });
setSetting(db, 'google_tokens', LEGACY_TOK);
setSetting(db, 'google_email', { email: 'novaxteam.order@gmail.com' });

// fetch giả lập: token endpoint + Gmail profile theo access token
const realFetch = globalThis.fetch; let profileFor = {}; let refreshFail = new Set();
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.startsWith('https://oauth2.googleapis.com/token')) {
    const p = new URLSearchParams(String(opts.body));
    if (p.get('grant_type') === 'refresh_token' && refreshFail.has(p.get('refresh_token'))) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
    const code = p.get('code') || p.get('refresh_token');
    return new Response(JSON.stringify({ access_token: 'acc-' + code, refresh_token: p.get('code') ? 'ref-' + code : undefined, expires_in: 3600, scope: LEGACY_TOK.scope }), { status: 200 });
  }
  if (u.includes('/gmail/v1/users/me/profile')) { const tok = String(opts.headers?.authorization || '').replace('Bearer ', ''); return new Response(JSON.stringify({ emailAddress: profileFor[tok] || 'someone@gmail.com' }), { status: 200 }); }
  if (u.includes('googleapis.com')) return new Response('{}', { status: 200 });
  return realFetch(url, opts);
};
test.after(() => { globalThis.fetch = realFetch; });

let central, teamX, teamY, novax;

test('1. Migration bổ sung: bảng google_connections + cột mới, KHÔNG đổi token cũ', () => {
  C.ensureConnections(db);
  for (const t of ['google_connections', 'team_connection_history', 'gmail_migrations']) assert.ok(db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(t), t);
  for (const [tb, col] of [['teams', 'gmail_connection_id'], ['accounts', 'review_status'], ['orders', 'gmail_message_id'], ['inbound_labels', 'gmail_connection_id']]) assert.ok(db.prepare(`pragma table_info(${tb})`).all().some(c => c.name === col), col);
  const leg = C.legacyConnection(db);
  assert.equal(leg.token_key, 'google_tokens'); assert.equal(leg.is_legacy, 1); assert.equal(leg.monitoring, 1);
  assert.deepEqual(getSetting(db, 'google_tokens'), LEGACY_TOK);
  C.ensureConnections(db); assert.equal(db.prepare('SELECT COUNT(*) n FROM google_connections WHERE is_legacy = 1').get().n, 1); // idempotent
});

test('2. Tạo connection mới: token riêng, không trả token ra API', () => {
  central = C.createConnection(db, { display_name: 'POD Central', expected_email: 'central@gmail.com' });
  assert.match(central.token_key, /^gc_tokens:/); assert.notEqual(central.token_key, 'google_tokens');
  const pub = C.publicConnection(db, central); assert.equal('token_key' in pub, false); assert.equal(pub.has_token, false);
  assert.throws(() => C.createConnection(db, { display_name: 'x', expected_email: 'central@gmail.com' }), /Đã có/);
  assert.throws(() => C.createConnection(db, { display_name: 'x', expected_email: 'not-an-email' }), /không hợp lệ/);
});

test('3. OAuth: state riêng từng connection, chọn tài khoản, login_hint = email dự kiến', () => {
  const u = new URL(G.authUrl(db, 'http://127.0.0.1:1/cb', central.id));
  assert.match(u.searchParams.get('prompt'), /select_account/);
  assert.equal(u.searchParams.get('login_hint'), 'central@gmail.com');
  assert.ok(u.searchParams.get('state').length >= 16);
});

test('4. OAuth sai email → KHÔNG lưu token, KHÔNG đụng token NovaX', async () => {
  const st = new URL(G.authUrl(db, 'http://127.0.0.1:1/cb', central.id)).searchParams.get('state');
  profileFor['acc-wrongcode'] = 'metashop.work@gmail.com';
  await assert.rejects(G.exchangeCode(db, 'wrongcode', st, 'http://127.0.0.1:1/cb'), e => e.code === 'EMAIL_MISMATCH');
  assert.equal(getSetting(db, central.token_key, null), null);
  assert.deepEqual(getSetting(db, 'google_tokens'), LEGACY_TOK);
  await assert.rejects(G.exchangeCode(db, 'x', st, 'http://127.0.0.1:1/cb'), /state/); // state dùng một lần
});

test('5. OAuth đúng email → lưu vào khoá riêng; NovaX giữ nguyên', async () => {
  const st = new URL(G.authUrl(db, 'http://127.0.0.1:1/cb', central.id)).searchParams.get('state');
  profileFor['acc-goodcode'] = 'central@gmail.com';
  const r = await G.exchangeCode(db, 'goodcode', st, 'http://127.0.0.1:1/cb');
  assert.equal(r.cid, central.id);
  assert.equal(getSetting(db, central.token_key).refresh_token, 'ref-goodcode');
  assert.deepEqual(getSetting(db, 'google_tokens'), LEGACY_TOK);
  const c = C.getConnection(db, central.id); assert.equal(c.verified_email, 'central@gmail.com'); assert.equal(c.oauth_status, 'connected');
  assert.equal(G.isConnected(db, central.id), true); assert.equal(G.isConnected(db), true);
});

test('6. Refresh token độc lập: lỗi connection mới không ảnh hưởng NovaX', async () => {
  const t = getSetting(db, central.token_key); setSetting(db, central.token_key, { ...t, expires_at: 0 });
  refreshFail.add('ref-goodcode');
  await assert.rejects(G.accessToken(db, central.id));
  assert.equal(C.getConnection(db, central.id).oauth_status, 'error');
  assert.equal(await G.accessToken(db), 'legacy-access');
  refreshFail.clear();
  assert.equal(await G.accessToken(db, central.id), 'acc-ref-goodcode');
  assert.equal(getSetting(db, central.token_key).refresh_token, 'ref-goodcode'); // giữ refresh token khi Google không trả mới
});

test('7. Team chọn Gmail/Drive/Sheets connection độc lập + lịch sử thay đổi', () => {
  novax = S.createTeam(db, { code: 'NOVAX', name: 'NovaX', sheet_team_value: 'NovaX' });
  teamX = S.createTeam(db, { code: 'TRAM', name: 'Trâm', sheet_team_value: 'Team Trâm' });
  teamY = S.createTeam(db, { code: 'TRAN', name: 'Trân', sheet_team_value: 'Team Trân' });
  S.updateTeam(db, teamX.id, { gmail_connection_id: central.id, drive_connection_id: central.id, sheets_connection_id: central.id, drive_folder_name: 'Team Trâm' });
  S.updateTeam(db, teamY.id, { gmail_connection_id: central.id, sheets_connection_id: central.id });
  assert.equal(S.getTeam(db, teamX.id).gmail_connection_id, central.id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM team_connection_history WHERE team_id = ?').get(teamX.id).n, 3);
  assert.throws(() => S.updateTeam(db, teamX.id, { gmail_connection_id: 'khong-co' }), /không tồn tại/);
});

test('8. Gmail thực tế: Account ghi đè > Team > Gmail cũ', () => {
  const a = S.createAccount(db, { acc_name: 'TX1', source_email: 'tx1@icloud.com', team_id: teamX.id });
  const b = S.createAccount(db, { acc_name: 'NV1', source_email: 'nv1@icloud.com', team_id: novax.id });
  assert.equal(C.effectiveGmail(db, S.getAccount(db, a.id)), central.id);
  assert.equal(C.effectiveGmail(db, S.getAccount(db, b.id)), C.legacyConnection(db).id);
  db.prepare('UPDATE accounts SET gmail_connection_id = ? WHERE id = ?').run(C.legacyConnection(db).id, a.id);
  assert.equal(C.effectiveGmail(db, S.getAccount(db, a.id)), C.legacyConnection(db).id);
  db.prepare('UPDATE accounts SET gmail_connection_id = NULL WHERE id = ?').run(a.id);
});

test('9. Định tuyến chéo Gmail → Cần kiểm tra (NovaX ở Gmail mới, Team mới ở Gmail NovaX); không nhận diện theo Gmail trung tâm', async () => {
  const pdf = await makeDemoLabelPdf({ tracking: trk(), orderId: 'o' + rnd(), buyerId: 'b1', shipTo: ['A', 'B'] });
  const r1 = await processInbound(ctx(), { source: 'gmail', gmailConnectionId: central.id, gmailMessageId: 'm-' + rnd(), attachmentId: 'a', receivedAt: new Date(), headers: { from: 'X <nv1@icloud.com>', to: 'central@gmail.com' }, filename: 'l.pdf', pdf });
  assert.equal(r1.status, 'needs_review'); assert.match(r1.message, /Gmail/);
  const pdf2 = await makeDemoLabelPdf({ tracking: trk(), orderId: 'o' + rnd(), buyerId: 'b2', shipTo: ['A', 'B'] });
  const r2 = await processInbound(ctx(), { source: 'gmail', gmailConnectionId: C.legacyConnection(db).id, gmailMessageId: 'm-' + rnd(), attachmentId: 'a', receivedAt: new Date(), headers: { from: 'X <tx1@icloud.com>', to: 'novaxteam.order@gmail.com' }, filename: 'l.pdf', pdf: pdf2 });
  assert.equal(r2.status, 'needs_review');
  const pdf3 = await makeDemoLabelPdf({ tracking: trk(), orderId: 'o' + rnd(), buyerId: 'b3', shipTo: ['A', 'B'] });
  const r3 = await processInbound(ctx(), { source: 'gmail', gmailConnectionId: central.id, gmailMessageId: 'm-' + rnd(), attachmentId: 'a', receivedAt: new Date(), headers: { from: 'buyer@gmail.com', to: 'central@gmail.com' }, filename: 'l.pdf', pdf: pdf3 });
  assert.equal(r3.status, 'needs_review'); assert.match(r3.message, /tài khoản nguồn/);
});

test('10. Drive của Team chưa kiểm tra thư mục → KHÔNG upload (tránh nhầm Drive)', async () => {
  const pdf = await makeDemoLabelPdf({ tracking: trk(), orderId: 'o' + rnd(), buyerId: 'bx', shipTo: ['A', 'B'] });
  const before = db.prepare('SELECT COUNT(*) n FROM drive_files WHERE is_folder = 0').get().n;
  const r = await processInbound(ctx(), { source: 'gmail', gmailConnectionId: central.id, gmailMessageId: 'm-' + rnd(), attachmentId: 'a', receivedAt: new Date(), headers: { from: 'X <tx1@icloud.com>' }, filename: 'l.pdf', pdf });
  assert.equal(r.status, 'needs_review');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM drive_files WHERE is_folder = 0').get().n, before);
});

test('11. Đơn mới lưu snapshot connection + Message ID theo Gmail; chống trùng theo (Gmail, Message ID)', async () => {
  const acc = S.createAccount(db, { acc_name: 'NV2', source_email: 'nv2@icloud.com', team_id: novax.id });
  const mid = 'same-' + rnd(); const leg = C.legacyConnection(db).id;
  const pdf = await makeDemoLabelPdf({ tracking: trk(), orderId: 'o' + rnd(), buyerId: 'snap1', shipTo: ['A', 'B'] });
  const r = await processInbound(ctx(), { source: 'gmail', gmailConnectionId: leg, gmailMessageId: mid, attachmentId: 'a', receivedAt: new Date(), headers: { from: 'X <nv2@icloud.com>' }, filename: 'l.pdf', pdf });
  assert.equal(r.status, 'processed', JSON.stringify(r));
  const o = db.prepare('SELECT * FROM orders WHERE account_id = ? ORDER BY id DESC').get(acc.id);
  assert.equal(o.gmail_connection_id, leg); assert.equal(o.gmail_message_id, mid); assert.equal(o.source_email, 'nv2@icloud.com'); assert.ok(o.drive_folder_id);
  const again = await processInbound(ctx(), { source: 'gmail', gmailConnectionId: leg, gmailMessageId: mid, attachmentId: 'a', receivedAt: new Date(), headers: { from: 'X <nv2@icloud.com>' }, filename: 'l.pdf', pdf });
  assert.equal(again.status, 'duplicate');
});

test('12. Bật theo dõi Gmail mới cần OAuth đã xác minh; mặc định từ thời điểm bật', () => {
  const c2 = C.createConnection(db, { display_name: 'Chưa nối', expected_email: 'c2@gmail.com' });
  assert.throws(() => C.setMonitoring(db, c2.id, true), /Chưa kết nối/);
  const t0 = Date.now(); const c = C.setMonitoring(db, central.id, true);
  assert.equal(c.monitoring, 1); assert.ok(Date.parse(c.activation_at) >= t0 - 1000);
  const again = C.setMonitoring(db, central.id, true); assert.equal(again.activation_at, c.activation_at); // không reset mốc
  assert.throws(() => C.updateConnection(db, C.legacyConnection(db).id, { activation_at: '2020-01-01' }), /Không đổi thời điểm/);
});

test('13. Sheets client theo connection của Team + quota tách theo tài khoản', () => {
  const s = Y.sheetsForTeam('live', db, { ...S.getTeam(db, teamX.id), sheet_spreadsheet_id: 'X'.repeat(40) });
  assert.ok(s instanceof LiveSheets); assert.equal(s.cid, central.id);
  const sN = Y.sheetsForTeam('live', db, { ...S.getTeam(db, novax.id), sheets_connection_id: C.legacyConnection(db).id, sheet_spreadsheet_id: 'Y'.repeat(40) });
  assert.equal(sN.cid, null); // NovaX đi đúng đường token cũ
});

test('14. Dynamic Column Mapping theo tiêu đề (chuẩn hoá, không fuzzy) + phát hiện cột bị dời', async () => {
  const { SPEC_HEADERS } = await import('../../server/o27/sheets.js');
  const ok = Y.resolveColumns(SPEC_HEADERS.map(h => ` ${h.toUpperCase()} (*)\n`));
  assert.equal(ok.exact, true); assert.equal(ok.map.Tracking, 'AK');
  const sw = [...SPEC_HEADERS]; const i = sw.indexOf('Tracking'); [sw[i], sw[i + 1]] = [sw[i + 1], sw[i]];
  const mv = Y.resolveColumns(sw); assert.equal(mv.exact, false); assert.equal(mv.map.Tracking, 'AL'); assert.ok(mv.moved.some(m => m.header === 'Tracking' && m.expected === 'AK'));
  const fz = [...SPEC_HEADERS]; fz[i] = 'Trackng'; assert.ok(Y.resolveColumns(fz).missing.includes('Tracking'));
});

test('15. Mapping đặc biệt (DC ↔ Team Đức) phải được Admin xác nhận trước khi xác nhận nơi ghi', () => {
  S.updateTeam(db, teamY.id, { sheet_spreadsheet_id: 'T'.repeat(44), sheet_gid: 0, mapping_note: 'Xác nhận Team Đức' });
  db.prepare('UPDATE teams SET sheet_check = ?, sheet_template = ? WHERE id = ?').run(JSON.stringify({ ok: true, gid: 0 }), '{}', teamY.id);
  assert.throws(() => Y.confirmDestination(db, teamY.id, 'demo'), /xác nhận mapping/);
  Y.confirmMapping(db, teamY.id);
  assert.equal(Y.confirmDestination(db, teamY.id, 'demo').dest_active, 1);
});

const CSV = '﻿account_name,team_code,seller_code,icloud_email,gmail_alias\n'
  + 'N1,NovaX,,n1@icloud.com,central@gmail.com\n'
  + 'T1,Trâm,,t1@icloud.com,central@gmail.com\n'
  + 'T2,Trân,,t2@icloud.com,central@gmail.com\n'
  + 'US05,Trâm,,richard@ciloud.com,central@gmail.com\n'
  + 'U1,Không Có,,u1@icloud.com,central@gmail.com\n'
  + 'BAD,Trâm,,SAM JAN@icloud.com,central@gmail.com\n'
  + 'TX1,Trâm,,tx1@icloud.com,central@gmail.com\n'
  + 'T1,Trâm,,t1b@icloud.com,central@gmail.com\n'
  + 'S1,Trâm,Ai Đó,s1@icloud.com,central@gmail.com\n';

test('16. Import CSV: BOM, giữ dấu (Trâm ≠ Trân), alias dùng chung không lỗi, NovaX override, Cần kiểm tra thay vì tự sửa', () => {
  const pv = I.previewImport(db, CSV); const row = nm => pv.rows.find(r => r.account_name === nm);
  assert.equal(row('T1').team_name, 'Trâm'); assert.equal(row('T2').team_name, 'Trân');
  assert.equal(row('T1').status, 'new'); assert.equal(row('T1').gmail_actual, 'central@gmail.com'); assert.equal(row('T1').override, false);
  assert.equal(row('N1').override, true); assert.equal(row('N1').gmail_actual, 'novaxteam.order@gmail.com');
  assert.equal(row('US05').status, 'review'); assert.match(row('US05').issues.join(), /ciloud\.com/); assert.equal(row('US05').icloud_email, 'richard@ciloud.com');
  assert.equal(row('U1').status, 'review');
  assert.equal(row('BAD').status, 'invalid');
  assert.equal(row('TX1').status, 'existing');
  assert.equal(pv.rows.filter(r => r.account_name === 'T1')[1].status, 'conflict');
  assert.equal(row('S1').status, 'review');
  assert.equal(pv.summary.total, 9); assert.equal(pv.summary.team_count, 4);
});

test('17. Áp dụng import: không ghi đè, review = tắt, không bật theo dõi Gmail, không lấy email lịch sử', () => {
  const mon = db.prepare('SELECT id, monitoring FROM google_connections').all();
  const tx1 = S.getAccount(db, db.prepare("SELECT id FROM accounts WHERE acc_name = 'TX1'").get().id);
  const t0 = Date.now(); const r = I.applyImport(db, CSV);
  assert.equal(r.created, 3); assert.equal(r.review, 3);
  assert.deepEqual(db.prepare('SELECT id, monitoring FROM google_connections').all(), mon);
  const us = db.prepare("SELECT * FROM accounts WHERE acc_name = 'US05'").get();
  assert.equal(us.enabled, 0); assert.equal(us.review_status, 'needs_review'); assert.equal(us.source_email, 'richard@ciloud.com');
  assert.ok(Date.parse(db.prepare("SELECT activation_time FROM accounts WHERE acc_name = 'T1'").get().activation_time) >= t0 - 1000);
  assert.deepEqual(S.getAccount(db, tx1.id), tx1);
  assert.equal(I.applyImport(db, CSV).created, 0); // chạy lại không tạo trùng
});

test('18. Admin sửa & xác nhận Account Cần kiểm tra (không tự sửa)', () => {
  const us = db.prepare("SELECT * FROM accounts WHERE acc_name = 'US05'").get();
  assert.throws(() => I.confirmReview(db, us.id, {}), /nghi sai/);
  const ok = I.confirmReview(db, us.id, { source_email: 'richard@icloud.com' });
  assert.equal(ok.review_status, null); assert.equal(ok.enabled, 1); assert.match(ok.review_note, /ciloud/);
});

test('19. Bootstrap POD Central: chỉ xem trước mặc định, không đổi token NovaX', () => {
  const p = B.plan(db);
  assert.ok(p.teams.some(t => t.team === 'TRAM' && t.set.sheet_spreadsheet_id === B.TEAM_DEST.TRAM.sheet));
  assert.equal(B.TEAM_DEST.QUOC.value, 'Quốc'); assert.equal(B.TEAM_DEST.DC.value, 'Team Đức'); assert.ok(B.TEAM_DEST.DC.note);
  assert.deepEqual(getSetting(db, 'google_tokens'), LEGACY_TOK);
});

test('20. Chuyển Gmail: xem trước (iCloud Rule), chặn NovaX, không đổi đơn cũ, rollback', async () => {
  const GM = await import('../../server/gmailMigration.js');
  const leg = C.legacyConnection(db).id;
  const nv = db.prepare("SELECT id FROM accounts WHERE acc_name = 'NV2'").get().id;
  const before = db.prepare('SELECT id, gmail_connection_id FROM orders WHERE account_id = ?').all(nv);
  const pv = GM.previewMigration(db, { scope: 'accounts', account_ids: [nv], to_connection: central.id });
  assert.equal(pv.rows[0].novax, true); assert.match(pv.rows[0].icloud_rule, /central@gmail\.com/);
  assert.throws(() => GM.applyMigration(db, { scope: 'accounts', account_ids: [nv], to_connection: central.id }), /NovaX/);
  const tx1 = db.prepare("SELECT id FROM accounts WHERE acc_name = 'TX1'").get().id;
  const m = GM.applyMigration(db, { scope: 'accounts', account_ids: [tx1], to_connection: leg });
  assert.equal(m.status, 'applied'); assert.equal(C.effectiveGmail(db, S.getAccount(db, tx1)), leg);
  const later = GM.applyMigration(db, { scope: 'accounts', account_ids: [tx1], to_connection: central.id, effective_at: new Date(Date.now() + 3600e3).toISOString() });
  assert.equal(later.status, 'scheduled'); assert.equal(C.effectiveGmail(db, S.getAccount(db, tx1)), leg);
  GM.rollbackMigration(db, later.id); GM.rollbackMigration(db, m.id);
  assert.equal(C.effectiveGmail(db, S.getAccount(db, tx1)), central.id);
  assert.deepEqual(db.prepare('SELECT id, gmail_connection_id FROM orders WHERE account_id = ?').all(nv), before);
});

test('21. Trang đơn theo Team: NovaX chỉ thấy đơn NovaX; Team khác chỉ thấy đơn của mình; chưa kiểm tra → không ghi', async () => {
  const { pageCtx } = await import('../../server/o27/routes.js');
  const base = ctx();
  const nvIds = db.prepare('SELECT id FROM orders WHERE deleted_at IS NULL AND (team_id = ? OR team_id IS NULL)').all(novax.id).map(r => r.id);
  const pn = pageCtx(base, null); assert.equal(pn.legacy, true); assert.deepEqual(pn.orderIds.sort(), nvIds.sort());
  assert.equal(pageCtx(base, novax.id).legacy, true);
  const acc = db.prepare('SELECT * FROM accounts WHERE team_id = ? LIMIT 1').get(teamX.id);
  const id = Number(db.prepare("INSERT INTO orders(uid, stt, date, team, seller, acc_name, buyer_id, qty, status, tracking, account_id, team_id, source, created_at, updated_at) VALUES ('TP1', 9999, '2026-12-29', 'Trâm', '', ?, 'b', 1, 'x', ?, ?, ?, 'demo', datetime('now'), datetime('now'))").run(acc.acc_name, trk(), acc.id, teamX.id).lastInsertRowid);
  db.prepare('UPDATE teams SET sheet_spreadsheet_id = ?, sheet_gid = 0, sheet_template = NULL, dest_active = 0 WHERE id = ?').run('S'.repeat(44), teamX.id);
  const px = pageCtx(base, teamX.id);
  assert.equal(px.legacy, false); assert.equal(px.ready, false); assert.deepEqual(px.orderIds, [id]);
  assert.ok(!pn.orderIds.includes(id));
  assert.deepEqual(px.tpl.columns[2].validation?.values ?? ['Team Trâm'], ['Team Trâm']);
  assert.ok(px.dest && px.dest.spreadsheet_id === 'S'.repeat(44));
});

test('22. Lỗi DC: bật nhận email Central → đơn được tạo, thư mục Team TỰ tạo trên Drive Central (không Drive NovaX); thư mục của Account khác bị từ chối', async () => {
  const { reprocessInbound } = await import('../../server/pipeline.js');
  C.setMonitoring(db, central.id, true);
  assert.equal(C.getConnection(db, central.id).drive_upload_enabled, 1, 'bật nhận email = cho phép upload Drive của chính Account');
  const t = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamX.id);
  assert.equal(t.drive_connection_id, central.id);
  db.prepare('UPDATE teams SET drive_enabled = 0, drive_root_id = NULL, drive_label_id = NULL, drive_mockup_id = NULL, drive_folder_connection_id = NULL WHERE id = ?').run(teamX.id);
  // email cũ đang "Cần kiểm tra" (do Drive tắt) → duyệt lại giữ đúng Gmail Central và tạo đơn
  const stuck = db.prepare("SELECT id FROM inbound_labels WHERE status = 'needs_review' AND gmail_connection_id = ? AND local_path IS NOT NULL ORDER BY id DESC").get(central.id);
  const pdf = await makeDemoLabelPdf({ tracking: trk(), orderId: 'o' + rnd(), buyerId: 'bdc', shipTo: ['A', 'B'] });
  const r = stuck ? await reprocessInbound(ctx(), stuck.id) : await processInbound(ctx(), { source: 'gmail', gmailConnectionId: central.id, gmailMessageId: 'm-' + rnd(), attachmentId: 'a', receivedAt: new Date(), headers: { from: 'X <tx1@icloud.com>' }, filename: 'l.pdf', pdf });
  assert.equal(r.status, 'processed', r.message);
  const t2 = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamX.id);
  assert.equal(t2.drive_enabled, 1); assert.equal(t2.drive_folder_connection_id, central.id);
  const scopeRoot = db.prepare('SELECT id FROM drive_files WHERE name = ? AND is_folder = 1').get(`__conn_${central.id}`).id;
  let p = t2.drive_root_id; const chain = []; while (p) { chain.push(p); p = db.prepare('SELECT parent_id FROM drive_files WHERE id = ?').get(p)?.parent_id; }
  assert.ok(chain.includes(scopeRoot), 'thư mục Team nằm trong Drive của Central');
  if (stuck) assert.equal(db.prepare('SELECT gmail_connection_id FROM inbound_labels ORDER BY id DESC LIMIT 1').get().gmail_connection_id, central.id);
  // thư mục lưu thuộc Account khác (vd tạo nhầm trên NovaX) → không dùng, báo rõ
  db.prepare('UPDATE teams SET drive_folder_connection_id = ? WHERE id = ?').run(C.legacyConnection(db).id, teamX.id);
  const pdf2 = await makeDemoLabelPdf({ tracking: trk(), orderId: 'o' + rnd(), buyerId: 'bdc2', shipTo: ['A', 'B'] });
  const r2 = await processInbound(ctx(), { source: 'gmail', gmailConnectionId: central.id, gmailMessageId: 'm-' + rnd(), attachmentId: 'a', receivedAt: new Date(), headers: { from: 'X <tx1@icloud.com>' }, filename: 'l.pdf', pdf: pdf2 });
  assert.equal(r2.status, 'needs_review'); assert.match(r2.message, /Account khác/);
  db.prepare('UPDATE teams SET drive_folder_connection_id = ? WHERE id = ?').run(central.id, teamX.id);
  C.setMonitoring(db, central.id, false);
});
