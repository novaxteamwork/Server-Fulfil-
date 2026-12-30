// Kết nối Google thứ hai (Central) với OAuth Client RIÊNG — DB tạm, fetch GIẢ LẬP, không gọi Google thật
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.POD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'podcentral-'));
const { resetDemo } = await import('../../server/demo.js');
const { getSetting, setSetting } = await import('../../server/db.js');
const G = await import('../../server/google.js');
const C = await import('../../server/connections.js');
const O = await import('../../server/oauthClients.js');
const Y = await import('../../server/mt/sync.js');
const { importClient } = await import('../../server/importOAuthClient.js');

const db = await resetDemo();
const RD = 'http://127.0.0.1:5178/oauth/callback';
const SC = 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets';
const LEG = { access_token: 'nx-access', refresh_token: 'nx-refresh', expires_at: Date.now() + 3600e3, scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets' };
const NX_CLIENT = 'novax-client.apps.googleusercontent.com'; const CT_CLIENT = '665-central.apps.googleusercontent.com';
setSetting(db, 'google_oauth', { client_id: NX_CLIENT, client_secret: 'nx-secret-SHOULD-NOT-LEAK' });
setSetting(db, 'google_tokens', LEG);
setSetting(db, 'gmail_history', { cursor: 'nx-cursor-123' });
C.ensureConnections(db);
const legacy = C.legacyConnection(db);
db.prepare('UPDATE google_connections SET verified_email = ?, expected_email = ?, gmail_cursor = ?, activation_at = ? WHERE id = ?').run('novaxteam.order@gmail.com', 'novaxteam.order@gmail.com', 'nx-hist-1', '2026-12-22T07:00:27.649Z', legacy.id);
const central = C.createConnection(db, { display_name: 'POD Central', expected_email: 'dongnamecom@gmail.com' });
const snapNovax = () => ({ tok: JSON.stringify(getSetting(db, 'google_tokens')), oauth: JSON.stringify(getSetting(db, 'google_oauth')), row: JSON.stringify(db.prepare('SELECT verified_email, gmail_cursor, activation_at, monitoring, oauth_client_ref, token_key FROM google_connections WHERE id = ?').get(legacy.id)) });
const NX0 = snapNovax();

// ---- fetch giả lập: token endpoint phân biệt theo client_id; id_token có email/sub theo code ----
const realFetch = globalThis.fetch; const calls = []; const who = {}; const refreshFail = new Set(); let gmailFail = 0; let driveForbid = false; let sheetsForbid = false;
const jwt = claims => ['e30', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'sig'].join('.');
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url); const auth = String(opts.headers?.authorization || '').replace('Bearer ', ''); calls.push({ u, auth, body: String(opts.body || '') });
  if (u.startsWith('https://oauth2.googleapis.com/token')) {
    const p = new URLSearchParams(String(opts.body)); const cl = p.get('client_id');
    if (p.get('grant_type') === 'refresh_token') {
      if (refreshFail.has(p.get('refresh_token'))) return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }), { status: 400 });
      if (p.get('refresh_token').startsWith('ct-') && cl !== CT_CLIENT) return new Response(JSON.stringify({ error: 'unauthorized_client' }), { status: 401 }); // token Central chỉ refresh bằng Client Central
      if (p.get('refresh_token').startsWith('nx-') && cl !== NX_CLIENT) return new Response(JSON.stringify({ error: 'unauthorized_client' }), { status: 401 });
      return new Response(JSON.stringify({ access_token: 'acc2-' + p.get('refresh_token'), expires_in: 3600 }), { status: 200 });
    }
    const code = p.get('code'); const w = who[code] || { email: 'dongnamecom@gmail.com', sub: 'sub-central' };
    if (!p.get('code_verifier')) return new Response(JSON.stringify({ error: 'invalid_request', error_description: 'missing code_verifier' }), { status: 400 });
    return new Response(JSON.stringify({ access_token: 'ct-acc-' + code, refresh_token: w.noRefresh ? undefined : 'ct-ref-' + code, expires_in: 3600, scope: SC, id_token: jwt({ iss: 'https://accounts.google.com', aud: cl, exp: Date.now() / 1000 + 600, email: w.email, email_verified: true, sub: w.sub }) }), { status: 200 });
  }
  if (u.includes('/gmail/v1/users/me/profile')) {
    if (gmailFail) return new Response(JSON.stringify({ error: { message: 'Backend Error' } }), { status: gmailFail });
    const e = auth.startsWith('nx-') ? 'novaxteam.order@gmail.com' : Object.entries(who).find(([k]) => auth.includes(k))?.[1]?.email || 'dongnamecom@gmail.com';
    return new Response(JSON.stringify({ emailAddress: e, messagesTotal: 5 }), { status: 200 });
  }
  if (u.includes('/gmail/v1/users/me/messages')) return new Response(JSON.stringify({ messages: [] }), { status: 200 });
  if (u.includes('/drive/v3/about')) return new Response(JSON.stringify({ user: { emailAddress: auth.startsWith('nx-') ? 'novaxteam.order@gmail.com' : 'dongnamecom@gmail.com' } }), { status: 200 });
  if (u.includes('/drive/v3/files/')) return driveForbid ? new Response(JSON.stringify({ error: { message: 'File not found' } }), { status: 404 }) : new Response(JSON.stringify({ name: 'Teams', capabilities: { canAddChildren: true } }), { status: 200 });
  if (u.includes('sheets.googleapis.com')) {
    if (sheetsForbid) return new Response(JSON.stringify({ error: { message: 'The caller does not have permission' } }), { status: 403 });
    if (u.includes('/values/')) return new Response(JSON.stringify({ values: [[]] }), { status: 200 });
    return new Response(JSON.stringify({ properties: { title: 'Team A' }, sheets: [{ properties: { sheetId: 0, title: 'SAN PM' } }] }), { status: 200 });
  }
  if (u.includes('googleapis.com')) throw new Error('Gọi Google ngoài dự kiến: ' + u);
  return realFetch(url, opts);
};
test.after(() => { globalThis.fetch = realFetch; });
const live = () => ({ mode: 'live', db });
const start = (cid, bind = 'b-' + Math.random()) => ({ st: new URL(G.authUrl(db, RD, cid, { bind })).searchParams.get('state'), bind });

test('0. Nạp OAuth Client JSON riêng cho Central: kiểm tra, lưu 600, không đụng NovaX, không nhận Client trùng NovaX', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cj-')); const f = path.join(dir, 'c.json');
  fs.writeFileSync(f, JSON.stringify({ installed: { client_id: 'x' } }));
  assert.equal(importClient(db, { connectionId: central.id, ref: 'central', file: f, apply: true }).applied, false);
  fs.writeFileSync(f, JSON.stringify({ web: { client_id: NX_CLIENT, client_secret: 's', project_id: 'p', auth_uri: 'a', token_uri: 'https://oauth2.googleapis.com/token', redirect_uris: [RD] } }));
  assert.match(importClient(db, { connectionId: central.id, ref: 'central', file: f, apply: true }).errors.join(), /trùng Client của NovaX/);
  assert.throws(() => importClient(db, { connectionId: legacy.id, ref: 'central', file: f, apply: true }), /NovaX/);
  fs.writeFileSync(f, JSON.stringify({ web: { client_id: CT_CLIENT, client_secret: 'ct-secret-SHOULD-NOT-LEAK', project_id: 'orderpm', auth_uri: 'https://accounts.google.com/o/oauth2/auth', token_uri: 'https://oauth2.googleapis.com/token', redirect_uris: ['http://127.0.0.1:9999/x'] } }));
  assert.match(importClient(db, { connectionId: central.id, ref: 'central', file: f, apply: true }).errors.join(), /redirect_uris/);
  fs.writeFileSync(f, JSON.stringify({ web: { client_id: CT_CLIENT, client_secret: 'ct-secret-SHOULD-NOT-LEAK', project_id: 'orderpm', auth_uri: 'https://accounts.google.com/o/oauth2/auth', token_uri: 'https://oauth2.googleapis.com/token', redirect_uris: [RD] } }));
  const r = importClient(db, { connectionId: central.id, ref: 'central', file: f, apply: true });
  assert.equal(r.applied, true); assert.equal(JSON.stringify(r).includes('SHOULD-NOT-LEAK'), false);
  const saved = path.join(process.env.POD_DATA_DIR, 'credentials', 'central', 'oauth_client.json');
  assert.equal(fs.statSync(saved).mode & 0o777, 0o600); assert.equal(fs.statSync(path.dirname(saved)).mode & 0o777, 0o700);
  const pub = C.publicConnection(db, C.getConnection(db, central.id));
  assert.equal(pub.oauth_client.configured, true); assert.equal(pub.oauth_client.project_id, 'orderpm'); assert.equal(JSON.stringify(pub).includes('SHOULD-NOT-LEAK'), false);
  assert.deepEqual(snapNovax(), NX0);
});

test('1. NovaX hoạt động khi Central chưa kết nối (token & Client cũ)', async () => {
  assert.equal(G.isConnected(db, central.id), false);
  assert.equal(await G.accessToken(db), 'nx-access');
  const u = new URL(G.authUrl(db, RD, null, { bind: 'x' })); // luồng NovaX dùng Client cũ, scope cũ
  assert.equal(u.searchParams.get('client_id'), NX_CLIENT); assert.equal(u.searchParams.get('scope').includes('openid'), false);
});

test('3. Central đăng nhập SAI tài khoản (NovaX hoặc email khác) → từ chối, không lưu, không đụng NovaX', async () => {
  for (const email of ['novaxteam.order@gmail.com', 'metashop.work@gmail.com']) {
    const code = 'wrong' + email.length; who[code] = { email, sub: 'sub-' + email };
    const { st, bind } = start(central.id);
    await assert.rejects(G.exchangeCode(db, code, st, RD, { bind }), e => e.code === 'EMAIL_MISMATCH' && /KHÔNG được lưu/.test(e.message));
    assert.equal(getSetting(db, central.token_key, null), null);
  }
  assert.match(C.getConnection(db, central.id).last_error, /nhầm tài khoản/);
  assert.deepEqual(snapNovax(), NX0);
});

test('4–5. Callback sai state / hết hạn / sai phiên trình duyệt → từ chối', async () => {
  await assert.rejects(G.exchangeCode(db, 'c', 'khong-ton-tai', RD, { bind: 'x' }), e => e.code === 'BAD_STATE');
  const { st, bind } = start(central.id);
  await assert.rejects(G.exchangeCode(db, 'c', st, RD, { bind: 'cookie-khac' }), e => e.code === 'BAD_SESSION');
  await assert.rejects(G.exchangeCode(db, 'c', st, RD, { bind }), e => e.code === 'BAD_STATE'); // state dùng một lần
  const s2 = start(central.id); const all = getSetting(db, 'oauth_states'); all[s2.st].at = Date.now() - G.STATE_TTL - 1000; setSetting(db, 'oauth_states', all);
  await assert.rejects(G.exchangeCode(db, 'c', s2.st, RD, s2), e => e.code === 'STATE_EXPIRED');
  assert.equal(getSetting(db, central.token_key, null), null);
});

test('2 + 6. Hai yêu cầu OAuth đồng thời (NovaX & Central) không lẫn; Central dùng Client riêng + PKCE; NovaX giữ nguyên', async () => {
  const a = start(central.id); const b = start(null);
  const ua = new URL(G.authUrl(db, RD, central.id, { bind: 'z' }));
  assert.equal(ua.searchParams.get('client_id'), CT_CLIENT); assert.equal(ua.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(ua.searchParams.get('login_hint'), 'dongnamecom@gmail.com'); assert.equal(ua.searchParams.get('access_type'), 'offline'); assert.match(ua.searchParams.get('prompt'), /consent/);
  assert.ok(ua.searchParams.get('scope').split(' ').includes('openid'));
  who.good = { email: 'dongnamecom@gmail.com', sub: 'sub-central' };
  const r = await G.exchangeCode(db, 'good', a.st, RD, { bind: a.bind });
  assert.equal(r.cid, central.id); assert.equal(r.email, 'dongnamecom@gmail.com');
  const t = getSetting(db, central.token_key); assert.equal(t.refresh_token, 'ct-ref-good'); assert.equal(t.client_ref, 'central'); assert.equal('id_token' in t, false);
  const tokCall = calls.filter(c => c.u.includes('oauth2') && c.body.includes('code=good'))[0]; assert.match(tokCall.body, /client_id=665-central/); assert.match(tokCall.body, /code_verifier=/);
  const c = C.getConnection(db, central.id); assert.equal(c.oauth_status, 'connected'); assert.equal(c.google_sub, 'sub-central');
  assert.equal(c.monitoring, 0); assert.equal(c.drive_upload_enabled, 0); assert.equal(c.sheets_sync_enabled, 0); assert.equal(c.activation_at, null); // mặc định TẮT hết
  assert.ok(getSetting(db, 'oauth_states')[b.st], 'state NovaX vẫn còn, không bị luồng Central dùng mất');
  assert.deepEqual(snapNovax(), NX0);
  // đăng nhập lại khi đã có refresh token đúng Client → không ép consent
  assert.equal(new URL(G.authUrl(db, RD, central.id, { bind: 'z' })).searchParams.get('prompt'), 'select_account');
});

test('Google Account khác (sub khác dù cùng email) → từ chối', async () => {
  who.imposter = { email: 'dongnamecom@gmail.com', sub: 'sub-khac' }; const { st, bind } = start(central.id);
  await assert.rejects(G.exchangeCode(db, 'imposter', st, RD, { bind }), e => e.code === 'SUB_MISMATCH');
  assert.equal(getSetting(db, central.token_key).refresh_token, 'ct-ref-good');
});

test('7–8 + 15. Token Central hết hạn → refresh bằng Client Central; refresh thất bại không ảnh hưởng NovaX', async () => {
  setSetting(db, central.token_key, { ...getSetting(db, central.token_key), expires_at: 0 });
  assert.equal(await G.accessToken(db, central.id), 'acc2-ct-ref-good'); // mock chỉ cho Client Central refresh token Central
  setSetting(db, central.token_key, { ...getSetting(db, central.token_key), expires_at: 0 }); refreshFail.add('ct-ref-good');
  await assert.rejects(G.accessToken(db, central.id), /Làm mới token thất bại/);
  assert.equal(C.getConnection(db, central.id).oauth_status, 'error');
  assert.equal(await G.accessToken(db), 'nx-access'); assert.deepEqual(snapNovax(), NX0);
  refreshFail.clear(); await G.accessToken(db, central.id); assert.equal(C.getConnection(db, central.id).oauth_status, 'connected');
  // không dùng nhầm client: mọi request Google của Central mang token Central
  calls.length = 0; await G.gapi(db, 'https://gmail.googleapis.com/gmail/v1/users/me/profile', { cid: central.id }); await G.gapi(db, 'https://gmail.googleapis.com/gmail/v1/users/me/profile');
  assert.match(calls[0].auth, /^acc2-ct-/); assert.match(calls[1].auth, /^nx-/);
});

test('9–11. Kiểm tra chỉ đọc: Gmail lỗi API / Drive thiếu quyền (drive.file) / Sheets thiếu quyền — phân loại rõ, không ghi', async () => {
  db.prepare("INSERT INTO teams (code, name, status, sheet_spreadsheet_id, sheet_gid, sheet_name, sheets_connection_id, created_at, updated_at) VALUES ('TA', 'Team A', 'active', 'ss-team-a', 0, 'SAN PM', ?, datetime(), datetime())").run(central.id);
  db.prepare('UPDATE google_connections SET drive_root_id = ? WHERE id = ?').run('17YRyXr0oZ7Z5G3V22VuuUHxmw6tezYDF', central.id);
  calls.length = 0; let r = await C.testConnection(live(), central.id);
  assert.equal(r.gmail, 'connected'); assert.equal(r.drive, 'connected'); assert.equal(r.sheets, 'connected'); assert.equal(r.email, 'dongnamecom@gmail.com');
  assert.ok(calls.every(c => !c.body || c.u.includes('oauth2')), 'không có request ghi (POST/PUT) tới API'); assert.equal(calls.some(c => /ss-novax|batchUpdate|:append|upload/.test(c.u)), false);
  gmailFail = 500; driveForbid = true; sheetsForbid = true; r = await C.testConnection(live(), central.id);
  assert.equal(r.gmail, 'error'); assert.equal(r.sheets, 'permission_missing');
  assert.equal(r.items.find(i => i.name === 'Thư mục quản lý Team').status, 'scope_limited'); // drive.file ≠ thiếu quyền chia sẻ
  gmailFail = 403; r = await C.testConnection(live(), central.id); assert.equal(r.gmail, 'permission_missing');
  gmailFail = 0; driveForbid = false; sheetsForbid = false;
  const pub = C.publicConnection(db, C.getConnection(db, central.id)); assert.ok(pub.check.items.length >= 3);
  assert.deepEqual(snapNovax(), NX0);
});

test('12. Central tạm dừng: Sheets/Drive bị chặn, NovaX không đổi', () => {
  db.prepare('UPDATE google_connections SET sheets_sync_enabled = 0, drive_upload_enabled = 0 WHERE id = ?').run(central.id);
  const team = db.prepare("SELECT * FROM teams WHERE name = 'Team A'").get();
  assert.equal(Y.sheetsAllowed(db, team), false);
  assert.equal(C.withTeamDrive({ mode: 'live', db, drive: {} }, { drive_connection_id: central.id }).driveDisabled, true);
  assert.equal(Y.sheetsAllowed(db, { sheets_connection_id: legacy.id }), true);
  assert.equal(Y.sheetsAllowed(db, { sheets_connection_id: null }), true);
});

test('17–18. Không tạo đơn / không quét lịch sử khi Central chưa bật Monitoring', async () => {
  const { syncGmail } = await import('../../server/sync.js');
  const before = db.prepare('SELECT COUNT(*) n FROM orders').get().n; calls.length = 0;
  const r = await syncGmail({ mode: 'live', db, drive: null }, { cid: central.id }).catch(e => ({ err: e.message }));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n, before);
  assert.equal(calls.some(c => c.u.includes('/messages')), false, JSON.stringify(r));
  assert.equal(C.getConnection(db, central.id).historical_import, 0);
});

test('16 + 21. Thao tác Central không đổi cursor/mốc kích hoạt NovaX; không ghi chéo', () => {
  C.setMonitoring(db, central.id, true);
  const c = C.getConnection(db, central.id); assert.ok(c.activation_at); assert.equal(c.gmail_cursor, null);
  C.setMonitoring(db, central.id, false);
  assert.deepEqual(snapNovax(), NX0); assert.deepEqual(getSetting(db, 'gmail_history'), { cursor: 'nx-cursor-123' });
});

test('13. Ngắt kết nối Central chỉ xoá token Central (NovaX không thể ngắt từ đây)', () => {
  const tk = central.token_key; setSetting(db, tk + ':bak', getSetting(db, tk));
  setSetting(db, tk, null); db.prepare("UPDATE google_connections SET oauth_status = 'not_connected' WHERE id = ?").run(central.id);
  assert.equal(G.isConnected(db, central.id), false); assert.equal(G.isConnected(db), true); assert.deepEqual(snapNovax(), NX0);
  setSetting(db, tk, getSetting(db, tk + ':bak'));
});

test('14 + 19. Không ghi đè token NovaX; trạng thái giữ sau khởi động lại (đọc lại từ DB)', async () => {
  const { openDb } = await import('../../server/db.js'); const db2 = openDb('demo');
  assert.equal(JSON.stringify(getSetting(db2, 'google_tokens')), NX0.tok);
  assert.equal(G.isConnected(db2, central.id), true); O.clearClientCache(); assert.equal(O.getClient(db2, 'central').client_id, CT_CLIENT);
});

test('20. Không có secret/token trong log & audit', () => {
  const logs = db.prepare('SELECT * FROM activity_logs').all(); const s = JSON.stringify(logs) + JSON.stringify(C.listConnections(db).map(c => C.publicConnection(db, c)));
  for (const bad of ['SHOULD-NOT-LEAK', 'ct-ref-good', 'nx-refresh', 'nx-access']) assert.equal(s.includes(bad), false, bad);
});

test('Google không trả refresh token → không lưu, hướng dẫn rõ', async () => {
  const c2 = C.createConnection(db, { display_name: 'Thử', expected_email: 'c3@gmail.com' }); db.prepare("UPDATE google_connections SET oauth_client_ref = 'central' WHERE id = ?").run(c2.id);
  who.norefresh = { email: 'c3@gmail.com', sub: 's3', noRefresh: true }; const { st, bind } = start(c2.id);
  await assert.rejects(G.exchangeCode(db, 'norefresh', st, RD, { bind }), /refresh token/);
  assert.equal(G.isConnected(db, c2.id), false);
});

test('Bật Auto Sync cho Team của Central → Account Central được phép ghi Sheets (không chặn im lặng)', () => {
  const team = db.prepare("SELECT * FROM teams WHERE name = 'Team A'").get();
  db.prepare('UPDATE google_connections SET sheets_sync_enabled = 0 WHERE id = ?').run(central.id);
  db.prepare('UPDATE teams SET dest_active = 1 WHERE id = ?').run(team.id);
  assert.equal(Y.sheetsAllowed(db, team), false);
  Y.setAutoSync(db, team.id, true);
  assert.equal(Y.sheetsAllowed(db, db.prepare('SELECT * FROM teams WHERE id = ?').get(team.id)), true);
  assert.deepEqual(snapNovax(), NX0);
});
