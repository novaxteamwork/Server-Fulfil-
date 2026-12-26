// Test module Order → "Poshmark US T12" trên bảng GIẢ LẬP (không bao giờ chạm Google Sheets thật)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.POD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'podt12-'));
const { resetDemo } = await import('../../server/demo.js');
const { FakeSheets } = await import('../../server/o27/sheets.js');
const { colIndex, isoToSerial } = await import('../../server/o27/a1.js');
const C = await import('../../server/t12/core.js');
const E = await import('../../server/t12/engine.js');
const { fakeT12, FAKE_HEADERS, fakeDriveUrl } = await import('../../server/t12/fake.js');

const db = await resetDemo();
const GID = C.T12_GID;
const mkSheets = opts => new FakeSheets(fakeT12(opts), null);
const ctxOf = sheets => ({ db, mode: 'demo', sheets });
const sh = c => c.sheets.sheet(GID);
const cellAt = (c, row, L) => sh(c).cells[`${row - 1},${colIndex(L)}`];
const snapshot = c => JSON.parse(JSON.stringify(sh(c).cells));
const now = () => new Date().toISOString();
let seq = 0;
function mkOrder({ tracking, buyer, earning = 24.5, sale = '2026-12-26', created = now(), seller = 'Thơ', acc = 'FD23', mockup = '', label } = {}) {
  seq++;
  const stt = db.prepare('SELECT COALESCE(MAX(stt),0)+1 n FROM orders').get().n;
  const trk = tracking ?? `00940011${String(10000000000000 + seq)}`; // có số 0 ở đầu
  const id = Number(db.prepare(`INSERT INTO orders(uid, stt, date, team, seller, acc_name, buyer_id, earning, qty, status, label_url, mockup_mt, tracking, account_id, marketplace_order_id, source, sale_date, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,1,'Chưa đi',?,?,?,NULL,?,'gmail',?,?,?)`).run('T12-' + seq, stt, sale, 'NovaX', seller, acc, buyer ?? `buyer_${seq}`, earning,
    label ?? `https://drive.google.com/file/d/1LABELlabelLABELlabelLABEL${String(seq).padStart(4, '0')}/view`, mockup, trk, 'ord' + seq, sale, created, created).lastInsertRowid);
  return { id, trk };
}
const recOf = id => db.prepare("SELECT * FROM sheet_sync WHERE module_name = 'ORDER_T12' AND local_order_id = ?").get(id);
const allWrites = c => c.sheets.log.flat();
function assertNoProtected(c) {
  for (const rq of allWrites(c)) {
    assert.deepEqual(Object.keys(rq), ['updateCells'], 'chỉ updateCells');
    const r = rq.updateCells.range;
    assert.ok(r.endColumnIndex <= 34, 'trong A:AH');
    for (let i = r.startColumnIndex; i < r.endColumnIndex; i++) assert.ok(!C.PROTECTED.includes(C.LETTERS[i]), `không chạm cột bảo vệ ${C.LETTERS[i]}`);
    assert.ok(!rq.updateCells.fields.includes('*'));
  }
}

// ---------- Guard ----------
const uc = (c0, c1, values, fields = 'userEnteredValue', sheetId = GID, row = 9) => ({ updateCells: { range: { sheetId, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: c0, endColumnIndex: c1 }, rows: [{ values }], fields } });
const V = s => ({ userEnteredValue: { stringValue: s } });
test('Guard: chặn mọi lệnh chạm cột bảo vệ D, H, N, U, Y, AD, AE', () => {
  for (const L of C.PROTECTED) { const i = colIndex(L); assert.throws(() => C.guardT12Requests([uc(i, i + 1, [V('x')])], { sheetId: GID }), /cột được bảo vệ/, L); }
  assert.throws(() => C.guardT12Requests([uc(2, 5, [V('a'), V('b'), V('c')])], { sheetId: GID }), /cột được bảo vệ D/, 'lệnh gộp C:E chạm D');
  assert.ok(C.guardT12Requests([uc(4, 7, [V('a'), V('b'), V('c')])], { sheetId: GID }));
});
test('Guard: chặn field mask "*", công thức, chuỗi rỗng/null, giá trị giữ chỗ, sai worksheet, ngoài A:AH, lệnh khác updateCells, nhiều dòng', () => {
  const G = r => () => C.guardT12Requests(r, { sheetId: GID });
  assert.throws(G([uc(4, 5, [V('a')], '*')]), /field mask/);
  assert.throws(G([uc(4, 5, [V('a')], 'userEnteredValue,userEnteredFormat')]), /field mask/);
  assert.throws(G([uc(4, 5, [{ userEnteredValue: { formulaValue: '=1' } }])]), /công thức/);
  assert.throws(G([uc(4, 5, [V('')])]), /chuỗi rỗng/);
  assert.throws(G([uc(4, 5, [{}])]), /rỗng\/null/);
  for (const ph of ['N/A', 'Unknown', 'None', 'null', '-']) assert.throws(G([uc(4, 5, [V(ph)])]), /giữ chỗ/, ph);
  assert.throws(G([uc(4, 5, [V('a')], 'userEnteredValue', 999)]), /sai worksheet/);
  assert.throws(G([uc(34, 35, [V('a')])]), /A:AH/);
  assert.throws(G([uc(4, 5, [V('a')], 'userEnteredValue', GID, 1)]), /tiêu đề/);
  assert.throws(G([{ deleteDimension: {} }]), /updateCells/);
  assert.throws(G([{ appendCells: {} }]), /updateCells/);
  assert.throws(G([{ updateCells: { range: { sheetId: GID, startRowIndex: 8, endRowIndex: 10, startColumnIndex: 4, endColumnIndex: 5 }, rows: [{ values: [V('a')] }, { values: [V('b')] }], fields: 'userEnteredValue' } }]), /một dòng/);
  assert.throws(G([uc(4, 5, [V('a')], C.LABEL_FIELDS)]), /chỉ ô Q/);
  assert.throws(G([]), /không có lệnh/);
});

// ---------- Tiêu đề & dòng mẫu ----------
test('Tiêu đề 34 cột A:AH: chấp nhận khoảng trắng ("Team "), H1 công thức, Y1 trống, AC1 xuống dòng, A1 "v"', () => {
  assert.equal(C.EXPECTED.length, 34); assert.equal(C.EXPECTED[16].letter, 'Q'); assert.equal(C.EXPECTED[16].title, 'Label'); assert.equal(C.EXPECTED[33].letter, 'AH'); assert.equal(C.EXPECTED[20].title, 'Mockup MT'); assert.equal(C.EXPECTED[3].title, 'Team');
  assert.deepEqual(C.checkHeaders(FAKE_HEADERS), []);
  const shifted = [...FAKE_HEADERS]; shifted.splice(16, 0, 'Chèn'); shifted.length = 34;
  assert.ok(C.checkHeaders(shifted).length > 0, 'cột bị dịch → lỗi');
});
test('Dòng mẫu: Month 12 + Team FDx + công thức KHÔNG bị coi là đơn; dòng chỉ có công thức AD không phải dòng mẫu; không lấp khoảng trống lịch sử', async () => {
  const c = ctxOf(mkSheets()); const st = await E.readState(c, E.t12Settings(db, 'demo'), { fresh: true });
  assert.equal(st.analysis.lastData, 7); assert.equal(st.analysis.candidates[0].row, 8); assert.equal(st.analysis.candidates.length, 30);
  assert.ok(st.analysis.candidates.every(x => /^fdx$/i.test(x.team)));
  const c2 = ctxOf(mkSheets()); sh(c2).cells[`${11 - 1},${colIndex('K')}`] = { uev: { stringValue: 'NAVY' } }; // seller nhập dở ở dòng 11
  const st2 = await E.readState(c2, E.t12Settings(db, 'demo'), { fresh: true });
  assert.equal(st2.analysis.lastData, 11); assert.equal(st2.analysis.candidates[0].row, 12, 'không dùng dòng nhập dở, không lấp 8–10');
  const c3 = ctxOf(mkSheets()); sh(c3).cells[`${8 - 1},${colIndex('D')}`].uev = { stringValue: 'Trâm' };
  const st3 = await E.readState(c3, E.t12Settings(db, 'demo'), { fresh: true });
  assert.equal(st3.analysis.candidates[0].row, 9, 'dòng Team khác không phải dòng mẫu FDX');
});

// ---------- Ghi ----------
test('Đồng bộ đơn mới: ghi đúng ô được phép; Team FDx, công thức H/N/AD/AE, cột U/Y, dropdown và định dạng giữ nguyên; vùng bảo vệ I:L không ghi', async () => {
  const c = ctxOf(mkSheets()); const before = snapshot(c);
  const o = mkOrder({ mockup: 'https://drive.google.com/file/d/1MOCKUPmockupMOCKUPmockup0001/view' });
  const r = await E.syncBatch(c, [o.id]);
  assert.equal(r[0].status, 'synced', JSON.stringify(r)); assert.equal(r[0].row, 8);
  const after = snapshot(c);
  assert.deepEqual(cellAt(c, 8, 'D').uev, { stringValue: 'FDx' }, 'Team FDx giữ nguyên');
  for (const L of ['H', 'N', 'AD', 'AE']) assert.deepEqual(after[`7,${colIndex(L)}`], before[`7,${colIndex(L)}`], `công thức ${L} không đổi`);
  assert.equal(cellAt(c, 8, 'U'), undefined, 'không ghi Mockup MT'); assert.equal(cellAt(c, 8, 'Y'), undefined, 'Y trống');
  for (const L of ['I', 'J', 'K', 'L']) assert.equal(cellAt(c, 8, L)?.uev, undefined, `${L} thuộc vùng bảo vệ — không ghi`);
  assert.deepEqual(cellAt(c, 8, 'C').uev, { numberValue: isoToSerial('2026-12-26') }, 'ngày dạng số (native date)');
  assert.deepEqual(cellAt(c, 8, 'E').uev, { stringValue: 'Thơ' }); assert.deepEqual(cellAt(c, 8, 'F').uev, { stringValue: 'FD23' });
  assert.deepEqual(cellAt(c, 8, 'AH').uev, { stringValue: o.trk }, 'tracking là chuỗi, giữ số 0 đầu'); assert.equal(cellAt(c, 8, 'AH').uev.stringValue.length, o.trk.length);
  const q = cellAt(c, 8, 'Q'); assert.deepEqual(q.uev, { stringValue: 'PDF' }); assert.match(q.fmt.textFormat.link.uri, /1LABELlabel/); assert.equal(q.fmt.textFormat.bold, true); assert.equal(q.fmt.horizontalAlignment, 'CENTER');
  assert.deepEqual(after[`7,${colIndex('E')}`].dv, before[`7,${colIndex('E')}`].dv, 'dropdown giữ nguyên');
  for (const [k, v] of Object.entries(before)) { const [rr, cc] = k.split(',').map(Number); if (rr !== 7) assert.deepEqual(after[k], v, `ô ${k} ngoài dòng đích không đổi`); else if (v.dv) assert.deepEqual(after[k].dv, v.dv); }
  assert.equal(cellAt(c, 8, 'P')?.uev, undefined, 'dropdown P không có "Chưa đi" → để trống');
  assertNoProtected(c);
  assert.equal(recOf(o.id).status, 'synced');
});
test('Vùng bảo vệ mà tài khoản sửa được (warningOnly) → ghi Earning dạng số; không ghi Earning cho dòng khác', async () => {
  const fk = mkSheets(); fk.s.sheets[0].protectedRanges.forEach(p => { p.warningOnly = true; }); const c = ctxOf(fk);
  const o = mkOrder({ earning: 19.2 }); const r = await E.syncBatch(c, [o.id]);
  assert.equal(r[0].status, 'synced'); assert.deepEqual(cellAt(c, 8, 'L').uev, { numberValue: 19.2 });
  assert.equal(cellAt(c, 9, 'L')?.uev, undefined);
});
test('Chống trùng: tracking trong AH, Drive ID trong Q dạng chữ URL / liên kết native "PDF" / công thức HYPERLINK; bấm Sync nhiều lần', async () => {
  const c = ctxOf(mkSheets());
  const a = mkOrder({ tracking: '9400000000000000000900' }); // trùng AH dòng 2
  const b = mkOrder({ tracking: '9411', label: fakeDriveUrl(901) }); // trùng liên kết native
  const d = mkOrder({ tracking: '9412', label: fakeDriveUrl(902) }); // trùng công thức HYPERLINK
  const e = mkOrder({ tracking: '9413', label: fakeDriveUrl(904) }); // trùng chữ URL (dòng 6, không có tracking)
  const r = await E.syncBatch(c, [a.id, b.id, d.id, e.id]);
  assert.deepEqual(r.map(x => x.status), ['duplicate', 'duplicate', 'duplicate', 'duplicate'], JSON.stringify(r));
  assert.equal(c.sheets.log.length, 0, 'không ghi gì');
  const n = mkOrder(); await E.syncBatch(c, [n.id]); const r2 = await E.syncBatch(c, [n.id]); E.enqueue(db, 'demo', [n.id]);
  assert.equal(r2[0].status, 'skip'); assert.equal(c.sheets.log.length, 1, 'chỉ ghi một lần');
  const twin = mkOrder({ tracking: n.trk }); assert.equal((await E.syncBatch(c, [twin.id]))[0].status, 'duplicate');
});
test('Nhiều đơn: ghi các dòng mẫu liên tiếp; không ghi đè dòng có dữ liệu seller (ghi chú) — tự chọn dòng mẫu kế tiếp', async () => {
  const c = ctxOf(mkSheets()); sh(c).cells[`${9 - 1},${colIndex('G')}`] = { note: 'seller đang giữ dòng này' };
  const xs = [mkOrder(), mkOrder(), mkOrder()];
  const r = await E.syncBatch(c, xs.map(x => x.id));
  assert.deepEqual(r.map(x => x.row), [8, 10, 11], JSON.stringify(r));
  assert.equal(cellAt(c, 9, 'G').uev, undefined, 'dòng 9 không bị ghi');
});
test('Hai tiến trình đồng bộ chạy đồng thời → không ghi trùng', async () => {
  const c = ctxOf(mkSheets()); const o = mkOrder(); E.enqueue(db, 'demo', [o.id]);
  await Promise.all([E.syncBatch(c, [o.id]), E.syncBatch(c, [o.id])]);
  const rows = Object.keys(sh(c).cells).filter(k => sh(c).cells[k].uev?.stringValue === o.trk);
  assert.equal(rows.length, 1);
});
test('Mất phản hồi sau khi ghi (timeout): xác minh lại Sheet, không ghi lần hai', async () => {
  const c = ctxOf(mkSheets()); const o = mkOrder();
  c.sheets.fail = { on: 'write', applyThenFail: true };
  const r = await E.syncBatch(c, [o.id]); assert.equal(r[0].status, 'verify');
  db.prepare("UPDATE sheet_sync SET updated_at = '2000-01-01' WHERE local_order_id = ?").run(o.id);
  const v = await E.verifyPending(c); assert.equal(v[0].status, 'synced');
  assert.equal(c.sheets.log.length, 1, 'chỉ một lệnh ghi');
  assert.equal(Object.values(sh(c).cells).filter(x => x.uev?.stringValue === o.trk).length, 1);
});
test('Mất mạng trước khi ghi được áp dụng: xác minh thấy dòng trống → ghi lại đúng một lần', async () => {
  const c = ctxOf(mkSheets()); const o = mkOrder();
  c.sheets.fail = { on: 'write', message: 'fetch failed' };
  assert.equal((await E.syncBatch(c, [o.id]))[0].status, 'verify');
  assert.equal((await E.verifyPending(c))[0].status, 'pending');
  const r = await E.workerTick(c); assert.equal(r.find(x => x.orderId === o.id).status, 'synced');
  assert.equal(Object.values(sh(c).cells).filter(x => x.uev?.stringValue === o.trk).length, 1);
});
test('429 khi đọc → vào hàng chờ (lùi dần), không mất đơn; restart server → hàng chờ vẫn còn và được xử lý', async () => {
  const fk = mkSheets(); const c = ctxOf(fk); const o = mkOrder();
  E.enqueue(db, 'demo', [o.id]); E.invalidate();
  fk.fail = { on: 'read', status: 429, message: 'Google API 429' };
  const r = await E.syncBatch(c, [o.id]); assert.equal(r[0].status, 'pending'); assert.ok(recOf(o.id).next_attempt_at > now());
  // "restart": client mới, cùng DB, cùng bảng
  db.prepare('UPDATE sheet_sync SET next_attempt_at = NULL WHERE local_order_id = ?').run(o.id);
  const c2 = ctxOf(new FakeSheets(fk.s, null)); const r2 = await E.workerTick(c2);
  assert.equal(r2.find(x => x.orderId === o.id)?.status, 'synced');
});
test('Lỗi cấu trúc: sai tên worksheet, tiêu đề bị dịch, hết dòng mẫu FDX → dừng ghi, báo lỗi tiếng Việt, không retry liên tục', async () => {
  const f1 = mkSheets(); f1.s.sheets[0].title = 'Poshmark US T12 (copy)'; const o1 = mkOrder();
  let r = await E.syncBatch(ctxOf(f1), [o1.id]); assert.equal(r[0].status, 'error'); assert.match(r[0].message, /không phải "Poshmark US T12"/); assert.equal(f1.log.length, 0);
  assert.equal(recOf(o1.id).next_attempt_at, null, 'không tự thử lại');
  const f2 = mkSheets(); f2.s.sheets[0].cells[`0,${colIndex('Q')}`] = { uev: { stringValue: 'Tracking' } }; E.invalidate(); const o2 = mkOrder();
  r = await E.syncBatch(ctxOf(f2), [o2.id]); assert.equal(r[0].status, 'error'); assert.match(r[0].message, /Tiêu đề/); assert.equal(f2.log.length, 0);
  const f3 = mkSheets({ templates: 0 }); E.invalidate(); const o3 = mkOrder();
  r = await E.syncBatch(ctxOf(f3), [o3.id]); assert.equal(r[0].status, 'error'); assert.match(r[0].message, /Không còn dòng mẫu FDX phù hợp trong Poshmark US T12\./); assert.equal(f3.log.length, 0);
});
test('Đơn khác tháng 12 → Cần kiểm tra; thiếu tracking và label → Cần kiểm tra; nghi trùng (cùng Tên acc + ID Cus. + ngày) → Cần kiểm tra', async () => {
  const c = ctxOf(mkSheets());
  const a = mkOrder({ sale: '2027-01-02' });
  const b = mkOrder({ tracking: '', label: '' });
  const d = mkOrder({ acc: 'HIST1', buyer: 'hist_buyer_1', sale: '2026-12-24', tracking: '9499' }); // dòng 3: HIST1/hist_buyer_1/46380 (24/12)
  const r = await E.syncBatch(c, [a.id, b.id, d.id]);
  assert.deepEqual(r.map(x => x.status), ['review', 'review', 'review'], JSON.stringify(r));
  assert.equal(c.sheets.log.length, 0);
});
test('Thiếu dữ liệu: không ghi N/A/Unknown/0/chuỗi rỗng, không chặn đồng bộ; Status chỉ "Chưa đi" nếu dropdown cho phép', async () => {
  const fk = mkSheets(); fk.s.sheets[0].cells; for (let r = 1; r < 60; r++) { const k = `${r},${colIndex('P')}`; if (fk.s.sheets[0].cells[k]?.dv) fk.s.sheets[0].cells[k].dv = { condition: { type: 'ONE_OF_LIST', values: [{ userEnteredValue: 'Chưa đi' }, { userEnteredValue: 'đã đi' }] }, strict: true }; }
  const c = ctxOf(fk); const o = mkOrder({ earning: null, seller: 'Không có trong dropdown' });
  const r = await E.syncBatch(c, [o.id]); assert.equal(r[0].status, 'synced');
  assert.deepEqual(cellAt(c, 8, 'P').uev, { stringValue: 'Chưa đi' });
  assert.equal(cellAt(c, 8, 'E')?.uev, undefined, 'seller ngoài dropdown → để trống');
  for (const v of allWrites(c).flatMap(q => q.updateCells.rows[0].values)) { const s = v.userEnteredValue.stringValue; if (s !== undefined) assert.ok(s.trim() && !/^(n\/a|unknown|none|null|-)$/i.test(s)); if ('numberValue' in v.userEnteredValue) assert.ok(v.userEnteredValue.numberValue !== 0); }
});
test('Auto Sync: chỉ đơn mới sau mốc kích hoạt; mốc không reset; đơn cũ không tự đồng bộ', async () => {
  const c = ctxOf(mkSheets()); E.invalidate();
  const old = mkOrder({ created: '2026-01-01T00:00:00.000Z' });
  let cfg = E.saveT12Settings(db, 'demo', { auto_sync: true }); const act = cfg.activated_at; assert.ok(act);
  E.saveT12Settings(db, 'demo', { auto_sync: false }); cfg = E.saveT12Settings(db, 'demo', { auto_sync: true }); assert.equal(cfg.activated_at, act, 'không reset mốc kích hoạt');
  const fresh = mkOrder({ created: new Date(Date.now() + 1000).toISOString() });
  const r = await E.workerTick(c);
  assert.equal(r.find(x => x.orderId === fresh.id)?.status, 'synced'); assert.equal(recOf(old.id), undefined, 'đơn lịch sử không bị đồng bộ');
  E.saveT12Settings(db, 'demo', { auto_sync: false });
});
test('Label cập nhật: không tạo đơn mới; chỉ cập nhật Q và AH sau khi xác nhận', async () => {
  const c = ctxOf(mkSheets()); const o = mkOrder(); await E.syncBatch(c, [o.id]);
  const before = snapshot(c);
  db.prepare("UPDATE orders SET label_url = 'https://drive.google.com/file/d/1NEWLABELnewlabelNEWLABEL0001/view', tracking = '9400999988887777666655' WHERE id = ?").run(o.id);
  E.detectLabelUpdates(db, 'demo'); assert.equal(recOf(o.id).status, 'label_updated');
  E.enqueue(db, 'demo', [o.id]); assert.equal(recOf(o.id).status, 'label_updated', 'không tự ghi lại');
  const pv = await E.labelUpdatePreview(c, o.id); assert.equal(pv.sameRow, true);
  const r = await E.labelUpdateApply(c, o.id); assert.deepEqual(r.letters.sort(), ['AH', 'Q']);
  const after = snapshot(c);
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) { const L = C.LETTERS[Number(k.split(',')[1])]; if (!['Q', 'AH'].includes(L)) assert.deepEqual(after[k], before[k], `ô ${k} không đổi`); }
  assert.equal(cellAt(c, 8, 'AH').uev.stringValue, '9400999988887777666655'); assert.match(cellAt(c, 8, 'Q').fmt.textFormat.link.uri, /NEWLABEL/);
  assert.equal(recOf(o.id).status, 'synced'); assertNoProtected(c);
});
test('Hai module độc lập: đồng bộ T12 không đụng bảng/cấu hình Order 2027; demo không bao giờ trỏ bảng thật', async () => {
  const o27Before = db.prepare('SELECT COUNT(*) n FROM o27_sync').get().n; const o27cfg = db.prepare("SELECT value FROM settings WHERE key LIKE 'o27%'").all();
  const c = ctxOf(mkSheets()); const o = mkOrder(); await E.syncBatch(c, [o.id]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM o27_sync').get().n, o27Before);
  assert.deepEqual(db.prepare("SELECT value FROM settings WHERE key LIKE 'o27%'").all(), o27cfg);
  assert.equal(E.t12Settings(db, 'demo').spreadsheet_id, C.DEMO_T12_ID);
  assert.throws(() => E.saveT12Settings(db, 'demo', { sheet_name: 'SAN PM' }), /Không được đồng bộ/);
  const src = fs.readFileSync(new URL('../../server/t12/engine.js', import.meta.url), 'utf8');
  assert.ok(!/o27\/engine|o27_sync/.test(src), 'engine T12 không dùng engine/bảng của Order 2027');
});
