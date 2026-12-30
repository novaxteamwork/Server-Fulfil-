// Nơi ghi cũ chỉ dành cho Team được chỉ định (DB tạm + bảng giả lập; không chạm Google thật)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.POD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'podlegacy-'));
const { resetDemo } = await import('../../server/demo.js');
const { DemoDrive } = await import('../../server/drive.js');
const { o27Ctx } = await import('../../server/o27/routes.js');
const M = await import('../../server/o27/model.js');
const E = await import('../../server/o27/engine.js');
const S = await import('../../server/mt/service.js');
const db = await resetDemo();
const base = () => ({ mode: 'demo', db, drive: new DemoDrive(db) });
const rnd = () => Math.random().toString(36).slice(2, 8);
let n = 0;
function addOrder(acc) {
  const a = S.getAccount(db, acc.id); n++; const t = `9400${String(Date.now()).slice(-9)}${String(n).padStart(9, '0')}`; const ts = new Date().toISOString();
  const stt = db.prepare('SELECT COALESCE(MAX(stt),0)+1 n FROM orders').get().n;
  const id = Number(db.prepare(`INSERT INTO orders(uid, stt, date, team, seller, acc_name, buyer_id, earning, qty, status, label_url, tracking, account_id, source, sale_date, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,1,'Chưa đi',?,?,?,'demo',?,?,?)`).run('LG' + n, stt, '2026-12-20', a.team, a.seller, a.acc_name, 'buyer_' + n, 20, `https://drive.google.com/file/d/${'L'.repeat(28)}${n}/view`, t, a.id, '2026-12-20', ts, ts).lastInsertRowid);
  S.stampOrder(db, id, a); return { id, trk: t };
}

test('Nơi ghi cũ (SAN PM cũ + Poshmark US T12) chỉ nhận đơn của Team được chỉ định — không ghi chéo đơn Team khác', async () => {
  const { setSetting } = await import('../../server/db.js');
  const L = await import('../../server/legacyRoute.js');
  const T12 = await import('../../server/t12/engine.js');
  const own = S.createTeam(db, { code: 'OWN' + rnd().toUpperCase().slice(0, 4), name: 'Chủ' });
  const other = S.createTeam(db, { code: 'OTH' + rnd().toUpperCase().slice(0, 4), name: 'Khác' });
  const aOwn = S.createAccount(db, { acc_name: 'OWN1', icloud_email: `own${rnd()}@icloud.com`, team_id: own.id });
  const aOth = S.createAccount(db, { acc_name: 'OTH1', icloud_email: `oth${rnd()}@icloud.com`, team_id: other.id });
  const oOwn = addOrder(aOwn), oOth = addOrder(aOth);
  assert.equal(L.legacyBlock(db, oOth.id), null, 'chưa cấu hình → không giới hạn (hành vi cũ)');
  setSetting(db, 'legacy_dest_teams', [own.code]);
  try {
    assert.equal(L.legacyBlock(db, oOwn.id), null);
    assert.match(L.legacyBlock(db, oOth.id), /chỉ dành cho Team Chủ/);
    const c = o27Ctx(base());
    assert.match(E.routeBlock(db, M.o27Settings(db, 'demo'), oOth.id), /chỉ dành cho Team Chủ/);
    assert.equal(E.routeBlock(db, M.o27Settings(db, 'demo'), oOwn.id), null);
    const q = T12.enqueue(db, 'demo', [oOwn.id, oOth.id]);
    assert.ok(q.includes(oOwn.id) && !q.includes(oOth.id), 'đơn Team khác không vào hàng chờ T12');
    void c;
  } finally { setSetting(db, 'legacy_dest_teams', null); }
});
