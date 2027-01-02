// Nhận diện tiêu đề SAN PM theo tên (alias có kiểm soát) + ghi đúng cột thật — DB tạm + bảng tính GIẢ LẬP (không chạm Google thật)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.POD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'podhdr-'));
const { resetDemo } = await import('../../server/demo.js');
const { DemoDrive } = await import('../../server/drive.js');
const { FakeSheets, SPEC_HEADERS } = await import('../../server/o27/sheets.js');
const L = await import('../../server/o27/layout.js');
const S = await import('../../server/mt/service.js');
const Y = await import('../../server/mt/sync.js');

const db = await resetDemo();
const fakes = {};
const base = () => ({ mode: 'demo', db, drive: new DemoDrive(db), sheetsOverride: t => (fakes[t.id] ||= FakeSheets.load(Y.fakeFile('demo', t), () => Y.fakeTeamSheet(t))) });
let n = 0;
const trk = () => `9400${String(Date.now()).slice(-9)}${String(++n).padStart(9, '0')}`;
const AL = 37, AK = 36; // chỉ số cột 0-based
function addOrder(acc) {
  const a = S.getAccount(db, acc.id); const t = trk(); const now = new Date().toISOString();
  const stt = db.prepare('SELECT COALESCE(MAX(stt),0)+1 n FROM orders').get().n;
  const id = Number(db.prepare(`INSERT INTO orders(uid, stt, date, team, seller, acc_name, buyer_id, earning, qty, status, label_url, tracking, account_id, source, sale_date, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,1,'Chưa đi',?,?,?,'demo',?,?,?)`).run('HD' + n, stt, '2026-12-20', a.team, a.seller, a.acc_name, 'buyer_' + n, 20, `https://drive.google.com/file/d/${'H'.repeat(28)}${n}/view`, t, a.id, '2026-12-20', now, now).lastInsertRowid);
  S.stampOrder(db, id, a);
  return { id, trk: t };
}
const sh = team => fakes[team.id].s.sheets[0];
const setHeader = (team, c, text) => { sh(team).cells[`0,${c}`] = { ...(sh(team).cells[`0,${c}`] || {}), uev: { stringValue: text } }; };
const header = (team, c) => sh(team).cells[`0,${c}`]?.uev?.stringValue;
const rowsWith = (team, tracking) => Object.entries(sh(team).cells).filter(([, c]) => c.uev?.stringValue === tracking).map(([k]) => k.split(',').map(Number));
const status = id => db.prepare('SELECT synchronization_status st, last_error e, destination_row_number r FROM o27_sync WHERE local_order_id = ?').all(id);
async function drain(times = 3) { for (let i = 0; i < times; i++) await Y.teamWorkerTick(base()); }

async function setupTeam(code, mutate) {
  const t = S.createTeam(db, { code, name: 'Team ' + code, sheet_team_value: 'Team ' + code, sheet_spreadsheet_id: `TEST-${code}-${'x'.repeat(30)}`, sheet_gid: 0 });
  const team = S.getTeam(db, t.id); base().sheetsOverride(team);
  if (mutate) mutate(team);
  const r = await Y.testConnection(base(), t.id);
  if (r.templateOk) Y.confirmDestination(db, t.id, 'demo');
  const seller = S.createSeller(db, { name: 'S' + code, team_id: t.id });
  const acc = S.createAccount(db, { acc_name: code + '01', source_email: `${code.toLowerCase()}@icloud.example`, alias: `central+${code.toLowerCase()}@example.com`, seller_id: seller.id });
  return { team: S.getTeam(db, t.id), acc, check: r };
}

test('Chuẩn hoá tiêu đề: hoa/thường, khoảng trắng, xuống dòng, ký tự đặc biệt, Unicode, (*)', () => {
  const N = L.normHeader;
  assert.equal(N('Image MT (*)'), N('Image MT(*)'));
  assert.equal(N('  image   mt\n(*) '), N('Image MT (*)'));
  assert.equal(N('ID Nhà​ in'), N('ID Nhà in'));
  assert.equal(N('ID Nhà in'), N('ID Nhà in'), 'NFD → NFC');
  assert.notEqual(N('ID Nha in'), N('ID Nhà in'), 'không tự bỏ dấu (chỉ alias đã khai báo)');
  assert.notEqual(N('Nhà in (*)'), N('ID Nhà in'));
});

test('Alias ID Pressify = ID Nhà in (mọi cách viết đã xác nhận) → cùng cột AL; không đoán tên khác', () => {
  for (const name of ['ID Pressify', 'ID Nhà in', 'ID Nhà In', 'ID nhà in', 'ID Nha in', ' id  NHÀ IN ']) {
    const h = [...SPEC_HEADERS]; h[AL] = name;
    const lay = L.resolveLayout(h);
    assert.equal(lay.ok, true, name); assert.equal(lay.phys[AL], AL, name); assert.equal(lay.identity, true, name);
  }
  const h = [...SPEC_HEADERS]; h[AL] = 'ID Xưởng in';
  const lay = L.resolveLayout(h); assert.equal(lay.phys[AL], null); assert.ok(lay.warnings.some(w => /ID Pressify/.test(w)), 'tên chưa xác nhận → không nhận');
});

test('Hai alias cùng xuất hiện / trùng tiêu đề / thiếu cột bắt buộc → lỗi thật (chặn ghi)', () => {
  const both = [...SPEC_HEADERS, 'ID Nhà in'];
  const a = L.resolveLayout(both); assert.equal(a.ok, false); assert.match(a.fatal.join(), /cùng nghĩa cùng xuất hiện.*ID Pressify.*ID Nhà in/);
  const dup = [...SPEC_HEADERS, 'Tracking'];
  const d = L.resolveLayout(dup); assert.equal(d.ok, false); assert.match(d.fatal.join(), /Trùng tiêu đề/);
  const miss = [...SPEC_HEADERS]; miss[AK] = 'Mã vận đơn';
  const m = L.resolveLayout(miss); assert.equal(m.ok, false); assert.match(m.fatal.join(), /Thiếu cột "Tracking"/);
  const opt = [...SPEC_HEADERS]; opt[AL] = '';
  assert.equal(L.resolveLayout(opt).ok, true, 'thiếu cột không bắt buộc (seller điền) chỉ cảnh báo');
});

test('Dời thứ tự cột: tìm đúng cột theo tên (ID Nhà in AL → AM, Tracking AK → AL)', () => {
  const h = [...SPEC_HEADERS]; h[AK] = 'ID Nhà in'; h[AL] = 'Tracking';
  const lay = L.resolveLayout(h);
  assert.equal(lay.ok, true); assert.equal(lay.phys[AK], AL); assert.equal(lay.phys[AL], AK);
  assert.ok(lay.moved.some(m => m.header === 'Tracking' && m.actual === 'AL'));
});

test('File dùng "ID Nhà in" ngay từ đầu → Test Connection OK, đồng bộ bình thường', async () => {
  const { team, acc, check } = await setupTeam('NHAIN', t => setHeader(t, AL, 'ID Nhà in'));
  assert.equal(check.templateOk, true, JSON.stringify(check.steps));
  const o = addOrder(acc);
  Y.queueTeamOrders(base(), team.id, [o.id]); await drain();
  assert.equal(status(o.id)[0].st, 'synced', JSON.stringify(status(o.id)));
  assert.equal(header(team, AL), 'ID Nhà in', 'không đổi tên tiêu đề trên bảng');
  const [[r, c]] = rowsWith(team, o.trk).filter(([, c]) => c === AK); assert.ok(r > 0 && c === AK);
  assert.equal(sh(team).cells[`${r},${AL}`]?.uev, undefined, 'không ghi vào cột ID Nhà in (seller điền)');
});

test('Tình huống thật: mẫu đọc lúc còn "ID Pressify", sau đó đổi tên → "ID Nhà in": KHÔNG còn kẹt, ghi đúng', async () => {
  const { team, acc } = await setupTeam('DUC');
  assert.equal(JSON.parse(S.getTeam(db, team.id).sheet_template).columns[AL].header, 'ID Pressify');
  setHeader(team, AL, 'ID Nhà in'); // người dùng đổi tên cột trên Google Sheets
  const o = addOrder(acc);
  Y.queueTeamOrders(base(), team.id, [o.id]); await drain();
  const st = status(o.id)[0];
  assert.equal(st.st, 'synced', st.e); assert.doesNotMatch(String(st.e), /ID Pressify/);
  assert.equal(rowsWith(team, o.trk).length, 2, 'F + Tracking của đúng 1 dòng');
});

test('Dời cột sau khi đã đọc mẫu: Tracking AK→AL, Label Y↔Z → ghi đúng cột thật theo tên, xác minh khớp', async () => {
  const { team, acc } = await setupTeam('MOVE');
  setHeader(team, AK, 'ID Nhà in'); setHeader(team, AL, 'Tracking');
  setHeader(team, 24, 'Design MT (*)'); setHeader(team, 25, 'Label (*)');
  const o = addOrder(acc);
  Y.queueTeamOrders(base(), team.id, [o.id]); await drain();
  const st = status(o.id)[0]; assert.equal(st.st, 'synced', st.e);
  const r = st.r - 1;
  assert.equal(sh(team).cells[`${r},${AL}`]?.uev?.stringValue, o.trk, 'tracking ở cột thật AL');
  assert.equal(sh(team).cells[`${r},${AK}`]?.uev, undefined, 'không ghi vào cột ID Nhà in');
  assert.match(sh(team).cells[`${r},25`]?.uev?.stringValue || '', /drive\.google\.com/, 'label ở cột thật Z');
  assert.equal(sh(team).cells[`${r},24`]?.uev, undefined, 'không ghi label vào Design MT');
  // Đơn tiếp theo: dòng cuối vẫn xác định đúng, không ghi đè
  const o2 = addOrder(acc); Y.queueTeamOrders(base(), team.id, [o2.id]); await drain();
  assert.equal(status(o2.id)[0].r, st.r + 1);
});

test('Hai alias cùng xuất hiện trên file → dừng ghi file đó, báo rõ nguyên nhân, không đánh dấu Synced', async () => {
  const { team, acc } = await setupTeam('AMBI');
  setHeader(team, 39, 'ID Nhà in'); sh(team).colCount = 40; // thêm cột AN "ID Nhà in" bên cạnh "ID Pressify"
  const o = addOrder(acc); const w0 = fakes[team.id].writes;
  Y.queueTeamOrders(base(), team.id, [o.id]); await drain();
  const st = status(o.id)[0];
  assert.notEqual(st.st, 'synced'); assert.match(st.e, /cùng nghĩa cùng xuất hiện/);
  assert.equal(fakes[team.id].writes, w0, 'không ghi gì'); assert.equal(rowsWith(team, o.trk).length, 0);
});

test('Thiếu cột bắt buộc (Tracking) → không ghi', async () => {
  const { team, acc } = await setupTeam('MISS');
  setHeader(team, AK, 'Mã vận đơn');
  const o = addOrder(acc); const w0 = fakes[team.id].writes;
  Y.queueTeamOrders(base(), team.id, [o.id]); await drain();
  const st = status(o.id)[0]; assert.notEqual(st.st, 'synced'); assert.match(st.e, /Thiếu cột "Tracking"/);
  assert.equal(fakes[team.id].writes, w0);
});

test('Retry: đơn đã có trên Sheet → không tạo dòng trùng; đơn chưa có → ghi đúng 1 lần dù worker chạy song song', async () => {
  const { team, acc } = await setupTeam('RTRY');
  const o = addOrder(acc);
  Y.queueTeamOrders(base(), team.id, [o.id]);
  await Promise.all([Y.teamWorkerTick(base()), Y.teamWorkerTick(base()), Y.teamWorkerTick(base())]); // hai đường chạy cùng lúc
  assert.equal(status(o.id)[0].st, 'synced'); assert.equal(rowsWith(team, o.trk).length, 2, 'một dòng (F + Tracking)');
  // Đơn đã có trên Sheet (lần ghi trước thành công một phần / seller dán tay) nhưng DB chưa ghi nhận
  const o2 = addOrder(acc); const r = sh(team).rowCount - 5;
  sh(team).cells[`${r},5`] = { uev: { stringValue: o2.trk } };
  Y.queueTeamOrders(base(), team.id, [o2.id]); await drain();
  const st = status(o2.id)[0]; assert.equal(st.st, 'duplicate', st.e); assert.equal(rowsWith(team, o2.trk).length, 1, 'không tạo dòng trùng');
});

test('Không ghi chéo Team: đơn Team A không vào file Team B (kể cả khi B đổi tên cột)', async () => {
  const a = await setupTeam('XA'); const b = await setupTeam('XB', t => setHeader(t, AL, 'ID Nhà In'));
  const oa = addOrder(a.acc);
  Y.queueTeamOrders(base(), b.team.id, [oa.id]); Y.queueTeamOrders(base(), a.team.id, [oa.id]); await drain();
  assert.equal(rowsWith(b.team, oa.trk).length, 0); assert.equal(rowsWith(a.team, oa.trk).length, 2);
});

test('Ngày (cột B) ghi kèm định dạng ngày của cột → ô đích mất định dạng vẫn không hiện số serial; không đổi format khác', async () => {
  const { team, acc } = await setupTeam('DATEF');
  const o = addOrder(acc);
  for (let r = 1; r < sh(team).rowCount; r++) { const c = sh(team).cells[`${r},1`]; if (c && !c.uev) delete sh(team).cells[`${r},1`]; } // ô B trống mất định dạng (như SAN PM Team Thảo dòng 3)
  Y.queueTeamOrders(base(), team.id, [o.id]); await drain();
  const st = status(o.id)[0]; assert.equal(st.st, 'synced', st.e); const r0 = st.r - 1;
  const b = sh(team).cells[`${r0},1`];
  assert.equal(typeof b.uev.numberValue, 'number');
  assert.equal(b.fmt?.numberFormat?.type, 'DATE'); assert.ok(b.fmt.numberFormat.pattern);
  assert.equal(b.fmt.textFormat?.bold, undefined, 'không ghi màu/đậm');
});

test('Cột Earning (N) bị bảo vệ: tài khoản KHÔNG có quyền → không ghi; được thêm quyền → ghi đơn mới + bổ sung ô trống dòng đã đồng bộ', async () => {
  const E = await import('../../server/o27/engine.js');
  const { team, acc } = await setupTeam('PROT', t => { sh(t).protectedRanges = [{ range: { sheetId: 0, startColumnIndex: 13, endColumnIndex: 14 }, warningOnly: false }]; }); // Google bỏ trường requestingUserCanEdit khi = false
  await Y.testConnection(base(), team.id);
  const o = addOrder(acc);
  Y.queueTeamOrders(base(), team.id, [o.id]); await drain();
  const st = status(o.id)[0]; assert.equal(st.st, 'synced', st.e);
  assert.equal(sh(team).cells[`${st.r - 1},13`]?.uev, undefined, 'không ghi vào cột khoá');
  sh(team).protectedRanges[0].requestingUserCanEdit = true; // Admin thêm dongnamecom vào danh sách được sửa
  await Y.testConnection(base(), team.id);
  const ctx = Y.teamCtx(base(), S.getTeam(db, team.id));
  const r = await E.fillSyncedBlanks(ctx, [o.id], ['N']);
  assert.equal(r.length, 1); assert.equal(r[0].ok, true); assert.equal(sh(team).cells[`${st.r - 1},13`]?.uev?.numberValue, 20);
  assert.deepEqual(await E.fillSyncedBlanks(Y.teamCtx(base(), S.getTeam(db, team.id)), [o.id], ['N']), [], 'không ghi lần hai');
  const o2 = addOrder(acc); Y.queueTeamOrders(base(), team.id, [o2.id]); await drain();
  const st2 = status(o2.id)[0]; assert.equal(st2.st, 'synced', st2.e); assert.equal(sh(team).cells[`${st2.r - 1},13`]?.uev?.numberValue, 20, 'đơn mới có Earning');
});

test('Công thức kéo sẵn tới cuối bảng (XLOOKUP ở I/L/U/V/Z) → đơn mới ghi ngay sau dòng dữ liệu cuối, giữ nguyên công thức; không nhảy xuống cuối lưới', async () => {
  const { team, acc } = await setupTeam('FORM');
  const o1 = addOrder(acc); Y.queueTeamOrders(base(), team.id, [o1.id]); await drain();
  const r1 = status(o1.id)[0]; assert.equal(r1.st, 'synced', r1.e);
  const grid = sh(team).rowCount; assert.ok(grid > r1.r + 5);
  for (let r = r1.r; r < grid; r++) for (const c of [8, 11, 20, 21, 25]) sh(team).cells[`${r},${c}`] = { uev: { formulaValue: `=IFERROR(XLOOKUP(AJ${r + 1},DESIGN!J:J,DESIGN!D:D),"")` } }; // như SAN PM Team Thảo
  const o2 = addOrder(acc); Y.queueTeamOrders(base(), team.id, [o2.id]); await drain();
  const r2 = status(o2.id)[0]; assert.equal(r2.st, 'synced', r2.e);
  assert.equal(r2.r, r1.r + 1, 'ghi ngay sau dòng dữ liệu cuối');
  assert.equal(sh(team).rowCount, grid, 'không chèn thêm dòng lưới');
  for (const c of [8, 11, 20, 21, 25]) assert.match(sh(team).cells[`${r2.r - 1},${c}`].uev.formulaValue, /^=IFERROR\(XLOOKUP/, 'công thức giữ nguyên');
  assert.equal(rowsWith(team, o2.trk).length, 2, 'đúng 1 dòng (F + Tracking)');
});

test('Cột ảnh AD/AE đổi tên như SAN PM NovaX ("Image Mockup MT", "Image MT" ở AE) → không chặn ghi, không ghi vào AD/AE, cột khác vẫn đúng', async () => {
  const { team, acc, check } = await setupTeam('IMGR', t => { setHeader(t, 29, 'Image Mockup MT (*)'); setHeader(t, 30, 'Image MT (*)'); });
  assert.equal(check.templateOk, true, JSON.stringify(check.steps?.filter(s => !s.ok)));
  const o = addOrder(acc);
  const E = await import('../../server/o27/engine.js');
  const ctx = Y.teamCtx(base(), S.getTeam(db, team.id));
  db.prepare("UPDATE o27_items SET image_mt = 'https://drive.google.com/file/d/IMG1/view', image_ms = 'https://drive.google.com/file/d/IMG2/view' WHERE order_id = ?").run(o.id);
  const pl = (await E.plan(ctx, [o.id])).plans[0];
  assert.deepEqual(pl.blocking, [], 'không bị chặn');
  for (const it of pl.items) for (const c of it.cells.filter(x => ['AD', 'AE'].includes(x.letter))) assert.notEqual(c.category, 'write', 'không ghi ' + c.letter);
  Y.queueTeamOrders(base(), team.id, [o.id]); await drain();
  const st = status(o.id)[0]; assert.equal(st.st, 'synced', st.e);
  const r0 = st.r - 1;
  assert.equal(sh(team).cells[`${r0},29`]?.uev, undefined); assert.equal(sh(team).cells[`${r0},30`]?.uev, undefined);
  assert.equal(sh(team).cells[`${r0},${AK}`]?.uev?.stringValue, o.trk, 'Tracking đúng cột AK');
  assert.equal(header(team, 29), 'Image Mockup MT (*)'); assert.equal(header(team, 30), 'Image MT (*)'); // không sửa tiêu đề thật
  // Các cột khác vẫn kiểm tra chặt: thiếu Tracking → vẫn chặn
  setHeader(team, AK, 'Mã vận đơn'); const o2 = addOrder(acc); Y.queueTeamOrders(base(), team.id, [o2.id]); await drain();
  assert.notEqual(status(o2.id)[0]?.st, 'synced');
});
