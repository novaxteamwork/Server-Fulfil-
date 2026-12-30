// Test module Order 2027 trên bảng tính GIẢ LẬP (không bao giờ chạm bảng thật)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.POD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'podo27-'));
const { resetDemo } = await import('../../server/demo.js');
const { DemoDrive } = await import('../../server/drive.js');
const { openDb, closeDb } = await import('../../server/db.js');
const { o27Ctx } = await import('../../server/o27/routes.js');
const { inspectTemplate, saveTemplate, COLS } = await import('../../server/o27/template.js');
const { SPEC_HEADERS, FakeSheets, sheetsFor } = await import('../../server/o27/sheets.js');
const M = await import('../../server/o27/model.js');
const E = await import('../../server/o27/engine.js');
const { modeDir } = await import('../../server/config.js');

let db = await resetDemo();
const mk = () => o27Ctx({ mode: 'demo', db, drive: new DemoDrive(db) });
const FAKE = () => path.join(modeDir('demo'), 'fake_san_pm.json');
const sheetOf = c => c.sheets.s.sheets[0];
const cell = (c, row, L) => sheetOf(c).cells[`${row - 1},${COLS.find(x => x.letter === L).index}`];
const uev = (c, row, L) => cell(c, row, L)?.uev;
const now = () => new Date().toISOString();
let seq = 0;
function mkOrder({ tracking, buyer = 'buyer_' + seq, earning = 28.8, sale = '2027-01-01', created = now(), acc = 'ACC01' } = {}) {
  seq++;
  const a = db.prepare('SELECT * FROM accounts WHERE id = ?').get(acc);
  const stt = db.prepare('SELECT COALESCE(MAX(stt),0)+1 n FROM orders').get().n;
  const trk = tracking || `94346501108370${String(77000000 + seq).padStart(8, '0')}`;
  const id = Number(db.prepare(`INSERT INTO orders(uid, stt, date, team, seller, acc_name, buyer_id, earning, qty, status, label_url, tracking, account_id, marketplace_order_id, source, sale_date, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,1,'Chưa đi',?,?,?,?,'demo',?,?,?)`).run('T' + seq, stt, sale, a.team, a.seller, a.acc_name, buyer, earning, `https://drive.google.com/file/d/${'L'.repeat(28)}${seq}/view`, trk, acc, 'ord' + seq, sale, created, created).lastInsertRowid);
  return { id, trk };
}

test('39 cột A:AM đúng thứ tự và tiêu đề (bố cục SAN PM 28/12/2026, Tracking ở AK)', () => {
  assert.equal(COLS.length, 39);
  assert.deepEqual(COLS.map(c => c.letter), ['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z','AA','AB','AC','AD','AE','AF','AG','AH','AI','AJ','AK','AL','AM']);
  assert.equal(COLS[24].key, 'label'); assert.equal(COLS[34].key, 'variant'); assert.equal(COLS[5].header, 'ID POSHMARK/DEPOP (*)');
  assert.deepEqual(COLS.filter(c => c.role === 'sheet').map(c => c.letter), ['AF', 'AG', 'AH', 'AJ', 'AL', 'AM']); assert.equal(COLS[36].key, 'tracking'); assert.equal(COLS[36].letter, 'AK');
  assert.ok(!COLS.some(c => /STT/i.test(c.header)));
});

test('Đọc mẫu SAN PM (chỉ đọc): tiêu đề, định dạng, dropdown, công thức, RULE', async () => {
  const c = mk(); const writes = c.sheets.writes;
  const t = await inspectTemplate(c.sheets, { gid: 0, title: 'SAN PM' });
  assert.equal(c.sheets.writes, writes, 'đọc mẫu không được ghi');
  assert.deepEqual(t.columns.map(x => x.header), SPEC_HEADERS);
  assert.equal(t.columns[0].headerFormat.bg, '#cc4033'); assert.equal(t.columns[0].headerFormat.bold, true); assert.equal(t.columns[0].headerFormat.wrap, 'WRAP');
  assert.deepEqual(t.columns[8].validation.values, ['T-Shirt', 'Hoodie', 'Sweatshirt']);
  assert.equal(t.columns[1].cellFormat.numberFormat.pattern, 'dd/mm/yyyy');
  for (const L of ['O', 'P', 'R', 'S', 'X']) assert.equal(t.columns.find(x => x.letter === L).formula.kind, 'array', L);
  assert.match(t.columns[14].formula.text, /'BẢNG GIÁ '!\$A\$4:\$H/); // giữ dấu cách cuối tên sheet
  assert.equal(t.automation.H, 'none-found'); assert.ok(t.findings.some(f => /Apps Script/.test(f)));
  assert.ok(t.rules.some(r => r.join(' ').includes('Sao chép chính xác mã ID TRACKING')));
  assert.equal(t.sheet.frozenRows, 1); assert.equal(t.headerHeight, 42);
  t.source = 'demo-sheet'; saveTemplate('demo', t);
});

test('Demo không thể tới bảng thật', () => {
  const s = sheetsFor('demo', db, M.PROD_SPREADSHEET_ID, FAKE());
  assert.ok(s instanceof FakeSheets); assert.notEqual(s.id, M.PROD_SPREADSHEET_ID);
});

test('Xem trước: thiếu thông tin KHÔNG chặn; F=AK=tracking; Y=link; không ghi cột công thức/cột người bán', async () => {
  const c = mk(); const { id, trk } = mkOrder({ buyer: '', earning: null });
  const { plans, destination } = await E.plan(c, [id]);
  const p = plans[0];
  assert.equal(p.blocking.length, 0, p.blocking.join(';'));
  assert.equal(destination.lastRow, 5, 'dòng 5 có Phí phát sinh lẻ → vẫn tính là dòng có dữ liệu');
  const it = p.items[0]; assert.equal(it.row, 6);
  const by = L => it.cells.find(x => x.letter === L);
  assert.deepEqual(by('F').value, { str: trk }); assert.deepEqual(by('AK').value, { str: trk }); for (const L of ['AF', 'AG', 'AH', 'AJ', 'AL', 'AM']) assert.equal(by(L).category, 'auto', L);
  assert.ok(by('Y').value.link.startsWith('https://drive.google.com/'));
  for (const L of ['O', 'P', 'R', 'S', 'X']) assert.equal(by(L).category, 'formula');
  for (const L of ['H', 'W']) assert.equal(by(L).category, 'auto');
  assert.equal(by('M').category, 'missing', 'số lượng chưa biết → để trống'); assert.equal(by('N').category, 'missing', 'earning chưa biết → để trống');
  assert.equal(by('G').category, 'missing');
  assert.equal(by('C').category, 'invalid', '"Team FDx" không có trong dropdown → để trống + cảnh báo'); assert.ok(p.warnings.some(w => /Team FDx/.test(w)));
  assert.ok(p.missing.includes('Số lượng')); assert.ok(p.missing.includes('Earning'));
});

test('Chưa xác nhận nơi ghi → không ghi gì', async () => {
  const c = mk(); const { id } = mkOrder(); const w = c.sheets.writes;
  const r = await E.syncOrders(c, [id]);
  assert.equal(r[0].status, 'blocked'); assert.equal(c.sheets.writes, w);
});

let first;
test('Đồng bộ: chỉ ghi ô được phép, giữ nguyên ARRAYFORMULA/MAP, tracking dạng chữ', async () => {
  M.saveO27Settings(db, 'demo', { confirmed_at: now(), confirmed_dest: 'DEMO-FAKE-SAN-PM:0' });
  db.prepare("UPDATE accounts SET team = 'NovaX' WHERE id = 'ACC01'").run();
  const c = mk(); const before = JSON.stringify(Object.fromEntries(['O', 'P', 'R', 'S', 'X'].map(L => [L, uev(c, 2, L)])));
  const { id, trk } = mkOrder({ buyer: 'roy_bo1', earning: 28.8, sale: '2027-12-01' }); first = { id, trk };
  const r = await E.syncOrders(c, [id]);
  assert.equal(r[0].status, 'synced', r[0].message);
  const c2 = mk(); const row = r[0].rows[0];
  assert.equal(JSON.stringify(Object.fromEntries(['O', 'P', 'R', 'S', 'X'].map(L => [L, uev(c2, 2, L)]))), before, 'công thức dòng 2 phải giữ nguyên');
  for (const L of ['A', 'O', 'P', 'R', 'S', 'X', 'H', 'W']) if (L !== 'A') assert.equal(uev(c2, row, L), undefined, `không ghi cột ${L}`);
  assert.deepEqual(uev(c2, row, 'F'), { stringValue: trk }); assert.deepEqual(uev(c2, row, 'AK'), { stringValue: trk }); for (const L of ['AF', 'AG', 'AH', 'AI', 'AJ', 'AL', 'AM']) assert.equal(uev(c2, row, L), undefined, `không ghi ${L}`);
  assert.deepEqual(uev(c2, row, 'N'), { numberValue: 28.8 }); assert.deepEqual(uev(c2, row, 'A'), { numberValue: 12 });
  assert.equal(uev(c2, row, 'C').stringValue, 'Team NovaX'); assert.equal(uev(c2, row, 'G').stringValue, 'roy_bo1');
  assert.equal(uev(c2, row, 'B').numberValue, 46722); // 01/12/2027 dạng ngày gốc
  const y = cell(c2, row, 'Y');
  assert.match(y.uev.stringValue, /^https:\/\/drive\.google\.com\/\S+$/, 'cột Y là link Drive gốc'); assert.equal(y.uev.formulaValue, undefined);
  for (const L of ['I', 'J', 'K', 'L', 'M', 'Q', 'T', 'U', 'V', 'Z', 'AI']) assert.equal(uev(c2, row, L), undefined, `ô thiếu ${L} để trống`);
  for (const rq of c2.sheets.log.flat()) if (rq.updateCells) assert.ok(rq.updateCells.range.endColumnIndex <= 39 && !['userEnteredValue,userEnteredFormat'].includes(rq.updateCells.fields));
  assert.equal(uev(c2, 1, 'A').stringValue, 'Month'); // tiêu đề không đổi
  assert.equal(c2.sheets.sheet(220006006).cells['1,1'].uev.stringValue, 'Sao chép chính xác mã ID TRACKING. Không thêm khoảng trắng.');
});

test('Chống trùng: bấm đồng bộ lại / khởi động lại không tạo dòng mới', async () => {
  let c = mk(); const w = c.sheets.writes;
  const r = await E.syncOrders(c, [first.id]); assert.equal(c.sheets.writes, w); assert.match(r[0].message, /đã đồng bộ/);
  closeDb('demo'); db = openDb('demo'); c = mk(); // "khởi động lại"
  assert.equal(M.listRows(db, 'demo', c.tpl, { orderIds: [first.id] })[0].sync.status, 'synced');
  await E.syncOrders(c, [first.id]); assert.equal(c.sheets.writes, w);
  const rows = Object.entries(sheetOf(c).cells).filter(([k, v]) => k.endsWith(',5') && v.uev?.stringValue === first.trk); assert.equal(rows.length, 1);
});

test('Tracking đã có trên SAN PM (đơn lịch sử) → Trùng đơn, không ghi', async () => {
  const c = mk(); const { id } = mkOrder({ tracking: '9400000000000000000001' }); const w = c.sheets.writes;
  const r = await E.syncOrders(c, [id]); assert.equal(r[0].status, 'duplicate'); assert.equal(c.sheets.writes, w);
});

test('Đơn nhiều sản phẩm: dòng liền kề, cùng tracking, Earning chỉ ở dòng đầu, giữ giá trị người bán nhập', async () => {
  const c = mk(); const { id, trk } = mkOrder({ earning: 45 });
  M.ensureItems(db, [id], c.tpl);
  const [it1] = db.prepare('SELECT id FROM o27_items WHERE order_id = ?').all(id);
  M.updateRows(db, 'demo', [{ id: it1.id, changes: { loai_ao: 'T-Shirt', size: 'L', so_mat: '1', color: 'Black', qty: 2, nha_in: 'MKP' } }], c.tpl);
  const it2 = M.addItem(db, id);
  M.updateRows(db, 'demo', [{ id: it2, changes: { loai_ao: 'Hoodie', size: 'XL', so_mat: '2', color: 'White', qty: 1 } }], c.tpl);
  assert.throws(() => M.updateRows(db, 'demo', [{ id: it2, changes: { earning: 10 } }], c.tpl), /dòng đầu/);
  assert.throws(() => M.updateRows(db, 'demo', [{ id: it2, changes: { size: 'XXXL' } }], c.tpl), /dropdown/);
  const r = await E.syncOrders(c, [id]); assert.equal(r[0].status, 'synced', r[0].message);
  const [a, b] = r[0].rows; assert.equal(b, a + 1);
  const c2 = mk();
  assert.equal(uev(c2, a, 'AK').stringValue, trk); assert.equal(uev(c2, b, 'AK').stringValue, trk); assert.equal(uev(c2, b, 'F').stringValue, trk);
  assert.deepEqual(uev(c2, a, 'N'), { numberValue: 45 }); assert.equal(uev(c2, b, 'N'), undefined);
  assert.deepEqual(uev(c2, a, 'M'), { numberValue: 2 }); assert.equal(uev(c2, b, 'I').stringValue, 'Hoodie'); assert.deepEqual(uev(c2, b, 'K'), { numberValue: 2 });
  assert.equal(c2.sheets.display(sheetOf(c2), a - 1, 23), 'T-Shirt-L-1-MKP'); // X tự tính trên bảng
  assert.equal(c2.sheets.display(sheetOf(c2), a - 1, 14), 7.5); // O tra BẢNG GIÁ
  assert.throws(() => M.updateRows(db, 'demo', [{ id: it1.id, changes: { color: 'Sand' } }], c.tpl), /đã đồng bộ/);
});

test('Ghi rồi mất phản hồi (timeout) → xác minh, KHÔNG ghi lần hai', async () => {
  const c = mk(); const { id, trk } = mkOrder();
  c.sheets.fail = { on: 'write', applyThenFail: true };
  const r = await E.syncOrders(c, [id]); assert.equal(r[0].status, 'verify');
  const c2 = mk(); const w = c2.sheets.writes;
  const r2 = await E.syncOrders(c2, [id]); assert.equal(r2[0].status, 'synced', r2[0].message); assert.equal(c2.sheets.writes, w, 'không gửi ghi lại');
  assert.equal(Object.entries(sheetOf(c2).cells).filter(([k, v]) => k.endsWith(',5') && v.uev?.stringValue === trk).length, 1);
});

test('Lỗi mạng trước khi ghi → xác minh thấy trống → ghi lại đúng một lần', async () => {
  const c = mk(); const { id, trk } = mkOrder();
  c.sheets.fail = { on: 'write', message: 'fetch failed' };
  assert.equal((await E.syncOrders(c, [id]))[0].status, 'verify');
  const c2 = mk(); assert.equal((await E.syncOrders(c2, [id]))[0].status, 'synced');
  assert.equal(Object.entries(sheetOf(mk()).cells).filter(([k, v]) => k.endsWith(',5') && v.uev?.stringValue === trk).length, 1);
});

test('Dòng đích có dữ liệu người dùng → Cần kiểm tra, không ghi đè', async () => {
  const c = mk(); const st = await E.readState(c.sheets, M.o27Settings(db, 'demo'), c.tpl);
  sheetOf(c).cells[`${st.lastRow},31`] = { uev: { stringValue: 'người bán gõ tay' } }; // AF ở dòng kế tiếp
  // dòng này giờ là dòng có dữ liệu → dòng đích dời xuống, không ghi đè
  c.sheets.save();
  const { id } = mkOrder(); const r = await E.syncOrders(mk(), [id]);
  assert.equal(r[0].status, 'synced'); assert.ok(r[0].rows[0] > st.lastRow + 1);
  assert.equal(uev(mk(), st.lastRow + 1, 'AF').stringValue, 'người bán gõ tay');
});

test('Tự động: chỉ đơn mới sau thời điểm kích hoạt; đơn lịch sử không tự đồng bộ', async () => {
  const old = mkOrder({ created: '2026-01-01T00:00:00.000Z' });
  M.saveO27Settings(db, 'demo', { auto_sync: true, activation_at: now(), new_only: true });
  const fresh = mkOrder({ created: new Date(Date.now() + 1000).toISOString() });
  const r = await E.workerTick(mk());
  assert.ok(r.some(x => x.orderId === fresh.id && x.status === 'synced'), JSON.stringify(r));
  assert.ok(!r.some(x => x.orderId === old.id));
  assert.equal(db.prepare('SELECT COUNT(*) c FROM o27_sync WHERE local_order_id = ?').get(old.id).c, 0);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM o27_sync WHERE local_order_id IN (SELECT id FROM orders WHERE uid NOT LIKE 'T%')").get().c, 0, '30 đơn demo có sẵn không bị đồng bộ');
  M.saveO27Settings(db, 'demo', { auto_sync: false });
});

test('Label cập nhật: cảnh báo + cập nhật đúng F, Y, AK sau khi xác nhận; không đổi ô khác', async () => {
  const c = mk(); const newTrk = '9434650110837099999999';
  const rowsBefore = M.listRows(db, 'demo', c.tpl, { orderIds: [first.id] }); const row = rowsBefore[0].sync.row;
  sheetOf(c).cells[`${row - 1},8`] = { uev: { stringValue: 'T-Shirt' } }; sheetOf(c).cells[`${row - 1},19`] = { uev: { stringValue: 'Đã đi' } }; c.sheets.save(); // người bán điền trên Sheets
  db.prepare("UPDATE orders SET tracking = ?, label_url = 'https://drive.google.com/file/d/NEWNEWNEWNEWNEWNEWNEWNEWNEW1/view' WHERE id = ?").run(newTrk, first.id);
  assert.equal(M.listRows(db, 'demo', c.tpl, { orderIds: [first.id] })[0].sync.label, 'Label cập nhật');
  const pv = await E.labelUpdatePreview(mk(), first.id);
  assert.deepEqual(pv.cells.map(x => x.letter), ['F', 'Y', 'AK']); assert.deepEqual(pv.rows, [row]); assert.ok(pv.warnings.some(w => /Đã đi/.test(w)));
  await E.labelUpdateApply(mk(), first.id);
  const c2 = mk();
  assert.equal(uev(c2, row, 'F').stringValue, newTrk); assert.equal(uev(c2, row, 'AK').stringValue, newTrk); assert.equal(uev(c2, row, 'AG'), undefined);
  assert.equal(uev(c2, row, 'I').stringValue, 'T-Shirt'); assert.equal(uev(c2, row, 'T').stringValue, 'Đã đi'); assert.deepEqual(uev(c2, row, 'N'), { numberValue: 28.8 });
  assert.equal(M.listRows(db, 'demo', c2.tpl, { orderIds: [first.id] })[0].sync.status, 'synced');
  const loc = await E.locate(mk(), first.id); assert.deepEqual(loc.rows, [row]);
});

test('Đổi tiêu đề SAN PM → tạm dừng đồng bộ, không ghi sai cột', async () => {
  const c = mk(); sheetOf(c).cells['0,5'] = { uev: { stringValue: 'ID MỚI' } }; c.sheets.save();
  const { id } = mkOrder(); const w = mk().sheets.writes;
  const r = await E.syncOrders(mk(), [id]); assert.equal(r[0].status, 'blocked');
  assert.match(M.o27Settings(db, 'demo').paused || r[0].message, /thay đổi|tiêu đề/);
  assert.equal(mk().sheets.writes, w);
});

test('Team không nhân đôi chữ "Team"; giá trị ngoài dropdown để trống', () => {
  assert.equal(M.teamValue('Đức'), 'Team Đức'); assert.equal(M.teamValue('Team Đức'), 'Team Đức'); assert.equal(M.teamValue(''), '');
  const c = mk();
  const vals = { ...Object.fromEntries(COLS.map(x => [x.key, ''])), team: 'Team Lạ', tracking: '1', _first: true };
  const cp = M.cellPlan(vals, c.tpl, M.o27Settings(db, 'demo'));
  assert.equal(cp.cells.find(x => x.letter === 'C').category, 'invalid'); assert.ok(cp.warnings.some(w => /dropdown/.test(w)));
});

test('Gợi ý sản phẩm từ email: Size chỉ điền khi khớp dropdown, số lượng theo số món', () => {
  const c = mk(); const { id } = mkOrder();
  db.prepare('UPDATE orders SET item_hints = ? WHERE id = ?').run(JSON.stringify([{ title: 'Tee A', size: 'US L' }, { title: 'Tee A', size: 'US L' }, { title: 'Hoodie B', size: 'US XXXL' }]), id);
  M.ensureItems(db, [id], c.tpl);
  const its = db.prepare('SELECT size, qty, hint FROM o27_items WHERE order_id = ? ORDER BY pos').all(id);
  assert.deepEqual(its.map(i => [i.size, i.qty]), [['L', 2], [null, 1]]);
  assert.match(its[1].hint, /XXXL/);
});

test('Cột được bảo vệ cả cột (A, H, W…) → không ghi; dòng vẫn ghi được các cột khác', async () => {
  const c = mk(); const sh = sheetOf(c);
  sh.cells['0,5'] = { uev: { stringValue: SPEC_HEADERS[5] } }; // khôi phục tiêu đề sau test trước
  sh.protectedRanges.push({ range: { sheetId: 0, startColumnIndex: 0, endColumnIndex: 1 }, warningOnly: false }, { range: { sheetId: 0, startColumnIndex: 22, endColumnIndex: 23 }, warningOnly: false });
  c.sheets.save();
  const t = await inspectTemplate(c.sheets, { gid: 0, title: 'SAN PM' }); t.source = 'demo-sheet'; saveTemplate('demo', t);
  M.saveO27Settings(db, 'demo', { paused: null });
  const { id } = mkOrder({ sale: '2027-03-05' });
  const r = await E.syncOrders(mk(), [id]);
  assert.equal(r[0].status, 'synced', r[0].message);
  assert.equal(uev(mk(), r[0].rows[0], 'A'), undefined, 'không ghi cột A được bảo vệ');
  assert.ok(uev(mk(), r[0].rows[0], 'B'));
});

test('Định dạng ngày theo mẫu cột B; Team khớp dropdown dạng "NovaX"', async () => {
  const f = await import('../../server/o27/fmt.js');
  const p = 'mm"/"dd"/"yyyy';
  assert.equal(f.fmtDateBy('2026-12-03', p), '12/03/2026');
  assert.equal(f.parseDateBy('12/03/2026', p), '2026-12-03');
  assert.equal(f.parseDateBy('03/12/2026', 'dd/mm/yyyy'), '2026-12-03');
  assert.throws(() => f.parseDateBy('23/12/2026', p));
  assert.equal(M.matchOption('Team NovaX'.replace(/^team\s+/i, ''), ['NovaX']), 'NovaX');
  assert.equal(M.matchOption('novax', ['NovaX']), 'NovaX');
  assert.equal(M.matchOption('Nova', ['NovaX']), null);
});

test('Google 429 giữa chừng → đơn không bị bỏ sót: vào "Chờ đồng bộ", hàng chờ tự ghi tiếp (kể cả khi tự động tắt)', async () => {
  M.saveO27Settings(db, 'demo', { auto_sync: false, paused: null });
  assert.ok(M.o27Settings(db, 'demo').confirmed_at, 'đã xác nhận nơi ghi ở test trước');
  const ids = [mkOrder({ sale: '2027-04-01' }).id, mkOrder({ sale: '2027-04-02' }).id, mkOrder({ sale: '2027-04-03' }).id];
  const c = mk(); c.sheets.fail = { on: 'read', status: 429, message: "Google API 429: Quota exceeded for quota metric 'Read requests'" };
  const r = await E.syncOrders(c, ids);
  assert.deepEqual(r.map(x => x.status), ['pending', 'pending', 'pending']);
  const st = id => db.prepare('SELECT synchronization_status s FROM o27_sync WHERE local_order_id = ?').all(id).map(x => x.s);
  for (const id of ids) assert.deepEqual(st(id), ['pending'], 'mọi đơn đều có trạng thái Chờ đồng bộ');
  assert.match(E.stats(db, 'demo').queue.reason, /giới hạn tốc độ/);
  // Hết thời gian chờ → bộ chạy nền ghi tiếp
  E.syncCooldown.until = 0; db.prepare("UPDATE o27_sync SET next_attempt_at = '2000-01-01' WHERE synchronization_status = 'pending'").run();
  const done = await E.workerTick(mk());
  for (const id of ids) assert.deepEqual(st(id), ['synced'], 'đơn #' + id + ': ' + JSON.stringify(done));
  // Không ghi trùng: mỗi đơn đúng 1 dòng
  const rows = ids.map(id => db.prepare('SELECT destination_row_number n FROM o27_sync WHERE local_order_id = ?').get(id).n);
  assert.equal(new Set(rows).size, 3);
});

test('Bấm Đồng bộ = đưa vào hàng chờ; đơn đã đồng bộ không bị đưa lại', async () => {
  const a = mkOrder({ sale: '2027-05-01' }).id;
  const c = mk();
  assert.equal(E.queueOrders(c, [a]), 1);
  await E.workerTick(mk());
  assert.equal(db.prepare('SELECT synchronization_status s FROM o27_sync WHERE local_order_id = ?').get(a).s, 'synced');
  assert.equal(E.queueOrders(mk(), [a]), 0);
});

test('Cột Y: chuẩn hoá link cũ → HYPERLINK "PDF" (giữ URL, giữ nền, không đụng cột khác); chống trùng đọc URL trong HYPERLINK', async () => {
  E.syncCooldown.until = 0;
  const c = mk(); const sh = sheetOf(c);
  const url = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view?usp=drivesdk';
  const r = 250; // dòng thử trong bảng giả lập
  sh.cells[`${r - 1},24`] = { uev: { stringValue: url }, runs: [{ startIndex: 0, format: { link: { uri: url } } }], fmt: { backgroundColor: { red: 1, green: 0.9, blue: 0.6 } } };
  sh.cells[`${r},24`] = { uev: { stringValue: 'ghi chú không phải link' } };
  sh.cells[`${r - 1},5`] = { uev: { stringValue: 'KHONG-DOI' } };
  c.sheets.save();
  const before = JSON.stringify(Object.fromEntries(Object.entries(sheetOf(mk()).cells).filter(([k]) => k.split(',')[1] !== '24')));
  const dry = await E.normalizeLabelColumn(mk());
  assert.ok(dry.rows.includes(r) && !dry.applied);
  const done = await E.normalizeLabelColumn(mk(), { apply: true });
  assert.ok(done.applied && done.verified);
  const s2 = sheetOf(mk()); const y = s2.cells[`${r - 1},24`];
  assert.equal(y.uev.formulaValue, `=HYPERLINK("${url}","PDF")`);
  assert.deepEqual(y.fmt.backgroundColor, { red: 1, green: 0.9, blue: 0.6 }, 'giữ màu nền');
  assert.equal(y.runs, undefined);
  assert.equal(s2.cells[`${r},24`].uev.stringValue, 'ghi chú không phải link');
  assert.equal(s2.colWidths[24], 70);
  const after = JSON.stringify(Object.fromEntries(Object.entries(s2.cells).filter(([k]) => k.split(',')[1] !== '24')));
  assert.equal(after, before, 'không đổi cột khác');
  assert.equal((await E.normalizeLabelColumn(mk())).changes, 0, 'chạy lại không còn gì để đổi');
  // Chống trùng: đơn có cùng nhãn (URL nằm trong HYPERLINK) → Trùng đơn
  const { id } = mkOrder({ sale: '2027-06-01' });
  db.prepare('UPDATE orders SET label_url = ? WHERE id = ?').run(url.replace('?usp=drivesdk', ''), id);
  const p = await E.plan(mk(), [id], { forWrite: true });
  assert.equal(p.plans[0].blockKind, 'duplicate', JSON.stringify(p.plans[0].blocking));
  assert.match(p.plans[0].blocking.join(' '), new RegExp(`dòng ${r}`));
  assert.equal(M.labelUrlOf(`=HYPERLINK("${url}","PDF")`), url);
});

test('Size từ email: US XXL → 2XL, bỏ phần SKU, không đoán khi không khớp', () => {
  const opts = ['S', 'M', 'L', 'XL', '2XL', '3XL', 'XS'];
  assert.equal(M.sizeFromEmail('US XXL', opts), '2XL');
  assert.equal(M.sizeFromEmail('US XXXL', opts), '3XL');
  assert.equal(M.sizeFromEmail('US S SKU: D016', opts), 'S');
  assert.equal(M.sizeFromEmail('US L', opts), 'L');
  assert.equal(M.sizeFromEmail('One Size', opts), null);
  assert.equal(M.sizeFromEmail('US 6XL', opts), null);
});

test('Đọc mẫu: cột Y/AB chứa =HYPERLINK(link,"PDF"/"Mockup") KHÔNG bị coi là cột công thức (vẫn ghi đơn mới)', async () => {
  E.syncCooldown.until = 0;
  const c = mk(); const sh = sheetOf(c);
  sh.cells['1,24'] = { uev: { formulaValue: '=HYPERLINK("https://drive.google.com/file/d/abc/view","PDF")' } };
  sh.cells['1,27'] = { uev: { formulaValue: '=HYPERLINK("https://drive.google.com/file/d/def/view","Mockup")' } };
  c.sheets.save();
  const t = await inspectTemplate(mk().sheets, { gid: 0, title: 'SAN PM' });
  assert.equal(t.columns[24].formula, null); assert.equal(t.columns[27].formula, null);
  t.source = 'demo-sheet'; saveTemplate('demo', t);
  const { id } = mkOrder({ sale: '2027-07-01' });
  const p = await E.plan(mk(), [id], { forWrite: true });
  assert.equal(p.plans[0].items[0].cells.find(x => x.letter === 'Y').category, 'write');
  delete sheetOf(mk()).cells['1,24'];
});

test('Size trống ở dòng ĐÃ đồng bộ: điền từ email (US XXL→2XL, bỏ SKU) + chỉ ghi ô J nếu SAN PM còn trống; ô người bán nhập giữ nguyên', async () => {
  E.syncCooldown.until = 0; M.saveO27Settings(db, 'demo', { paused: null });
  const t = await inspectTemplate(mk().sheets, { gid: 0, title: 'SAN PM' }); t.source = 'demo-sheet';
  const opts = ['S', 'M', 'L', 'XL', '2XL', '3XL']; t.columns[9].validation = { type: 'ONE_OF_LIST', strict: true, values: opts }; saveTemplate('demo', t);
  const a = mkOrder({ sale: '2027-08-01' }), b = mkOrder({ sale: '2027-08-02' });
  // Mô phỏng dữ liệu cũ: đồng bộ khi Size chưa đọc được
  for (const x of [a, b]) { db.prepare('UPDATE orders SET item_hints = ? WHERE id = ?').run(JSON.stringify([{ title: 'Tee', size: 'US XXL SKU: A1' }]), x.id); M.ensureItems(db, [x.id], mk().tpl); db.prepare('UPDATE o27_items SET size = NULL, hint = NULL, updated_at = ? WHERE order_id = ?').run(new Date(Date.now() + 1000).toISOString(), x.id); }
  const r = await E.syncOrders(mk(), [a.id, b.id]); assert.deepEqual(r.map(x => x.status), ['synced', 'synced']);
  const J = COLS.find(x => x.letter === 'J').index;
  assert.equal(sheetOf(mk()).cells[`${r[0].rows[0] - 1},${J}`]?.uev, undefined, 'J trống lúc đồng bộ');
  const c0 = mk(); sheetOf(c0).cells[`${r[1].rows[0] - 1},${J}`] = { uev: { stringValue: 'L' } }; c0.sheets.save(); // người bán tự nhập size cho đơn b
  db.prepare("UPDATE o27_items SET hint = 'Tee · Size: US XXL SKU: A1' WHERE order_id IN (?, ?)").run(a.id, b.id); // (dữ liệu cũ đã có gợi ý từ email)
  M.ensureItems(db, [a.id, b.id], mk().tpl);
  assert.equal(db.prepare('SELECT size FROM o27_items WHERE order_id = ?').get(a.id).size, '2XL', 'dòng đã đồng bộ, đã bị chạm vẫn được điền size từ email');
  const due = E.blankFillDue(db, 'demo'); assert.ok(due.includes(a.id) && due.includes(b.id));
  const before = JSON.stringify(Object.fromEntries(Object.entries(sheetOf(mk()).cells).filter(([k]) => Number(k.split(',')[1]) !== J)));
  const out = await E.fillSyncedBlanks(mk(), due);
  const sh = sheetOf(mk());
  assert.equal(sh.cells[`${r[0].rows[0] - 1},${J}`].uev.stringValue, '2XL');
  assert.equal(sh.cells[`${r[1].rows[0] - 1},${J}`].uev.stringValue, 'L', 'không ghi đè size người bán nhập');
  assert.equal(JSON.stringify(Object.fromEntries(Object.entries(sh.cells).filter(([k]) => Number(k.split(',')[1]) !== J))), before, 'chỉ cột J thay đổi');
  assert.ok(out.some(x => x.orderId === a.id && x.ok));
  assert.deepEqual(E.blankFillDue(db, 'demo').filter(id => [a.id, b.id].includes(id)), [], 'không ghi lần hai');
});

test('Bố cục mới: cột AD là công thức MAP kéo tới cuối bảng → không tính là dòng có dữ liệu', async () => {
  const c = mk(); const sh = sheetOf(c);
  const base = (await E.plan(mk(), [])).destination.lastRow;
  for (let r = 1; r < sh.rowCount - 1; r++) sh.cells[`${r},29`] = { ...(sh.cells[`${r},29`] || {}), uev: { formulaValue: `=MAP(ROW(AB${r + 1}:AB1198),LAMBDA(r,IFERROR(IMAGE("x"),"")))` } };
  c.sheets.save();
  const { id } = mkOrder({});
  const { plans, destination } = await E.plan(mk(), [id]);
  assert.equal(destination.lastRow, base, 'AD công thức không làm dời dòng cuối');
  assert.equal(plans[0].blocking.length, 0, plans[0].blocking.join(';'));
  assert.notEqual(plans[0].items[0].cells.find(x => x.letter === 'AD').category, 'write');
});
